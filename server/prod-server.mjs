#!/usr/bin/env node
/**
 * OPCardSort Unified Production & Docker Server
 * Serves:
 *   - Built Vite SPA from ./dist (with gzip compression for fast mobile catalog loading)
 *   - GET /healthz
 *   - GET /api/tessdata/eng.traineddata.gz (local disk-cached OCR language model)
 *   - GET /api/card-image?url=... (CORS-safe disk-cached card artwork proxy)
 *   - GET /api/hardware/status & POST /api/hardware/route
 *   - WS  /api/hardware/ws (+ optional USB serial forwarding via SERIAL_DEV=/dev/ttyUSB0)
 *
 * Supports HTTP (PORT=8080) and optional built-in HTTPS (HTTPS_PORT=8443 when
 * ENABLE_SELF_SIGNED_HTTPS=true or TLS_CERT_FILE / TLS_KEY_FILE are provided)
 * so phone browsers on LAN get a secure context for live camera access.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { WebSocket, WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');

const PORT = Number(process.env.PORT || 8080);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 8443);
const ENABLE_SELF_SIGNED_HTTPS =
  String(process.env.ENABLE_SELF_SIGNED_HTTPS || 'false').toLowerCase() === 'true';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT_DIR, '.cache'));
const IMAGE_CACHE_DIR = path.join(DATA_DIR, 'card-images');
const TESSDATA_CACHE_DIR = path.join(DATA_DIR, 'tessdata');
const BUNDLED_TESSDATA = path.resolve(ROOT_DIR, 'server/eng.traineddata.gz');
const CERT_DIR = path.join(DATA_DIR, 'certs');
const SERIAL_DEV = process.env.SERIAL_DEV || '';

const TESSDATA_UPSTREAM =
  'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz';

const ALLOWED_IMAGE_HOSTS = new Set([
  'en.onepiece-cardgame.com',
  'www.onepiece-cardgame.com',
  'asia-en.onepiece-cardgame.com',
  'optcgapi.com',
  'www.optcgapi.com',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.gz': 'application/gzip',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg']);

let serialStream = null;
if (SERIAL_DEV && fs.existsSync(SERIAL_DEV)) {
  serialStream = fs.createWriteStream(SERIAL_DEV, { flags: 'a' });
  console.log(`[Hardware] Forwarding sorter commands to serial device ${SERIAL_DEV}`);
}

const recentCommands = [];
const wsServers = [];

function broadcastWs(msg) {
  const raw = JSON.stringify(msg);
  for (const wss of wsServers) {
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    }
  }
}

function forwardToSerial(cmd, bin, cardId) {
  if (!serialStream) return;
  if (cmd === 'ROUTE') {
    serialStream.write(`SORT BIN:${bin} ID:${cardId || 'UNKNOWN'}\n`);
  } else {
    serialStream.write(`${cmd}\n`);
  }
}

function attachWebSocketUpgrade(serverInstance) {
  const wss = new WebSocketServer({ noServer: true });
  wsServers.push(wss);

  serverInstance.on('upgrade', (req, socket, head) => {
    if (req.url?.startsWith('/api/hardware/ws')) {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
        ws.send(
          JSON.stringify({
            type: 'HELLO',
            bridge: 'opcardsort-docker-server',
            serialConnected: Boolean(serialStream),
            ts: Date.now(),
            ready: true,
          })
        );
        ws.on('message', (data) => {
          try {
            const parsed = JSON.parse(String(data));
            const cmd = String(parsed.cmd || '');
            if (cmd === 'ROUTE') {
              const binNum = Number(parsed.bin);
              if (!Number.isInteger(binNum) || binNum < 1) {
                ws.send(JSON.stringify({ type: 'ERROR', message: 'bin must be integer >= 1' }));
                return;
              }
              forwardToSerial('ROUTE', binNum, parsed.cardId);
              const ack = {
                type: 'ACK',
                cmd: 'ROUTE',
                bin: binNum,
                binLabel: parsed.binLabel ?? '',
                cardId: parsed.cardId ?? '',
                latencyMs: 9,
                ts: Date.now(),
              };
              recentCommands.unshift(ack);
              if (recentCommands.length > 50) recentCommands.pop();
              broadcastWs(ack);
            } else if (cmd === 'HOME' || cmd === 'PING' || cmd === 'FEED') {
              forwardToSerial(cmd);
              ws.send(JSON.stringify({ type: 'ACK', cmd, latencyMs: 5, ts: Date.now() }));
            } else {
              ws.send(JSON.stringify({ type: 'ERROR', message: `Unsupported cmd: ${cmd}` }));
            }
          } catch {
            ws.send(JSON.stringify({ type: 'ERROR', message: 'Invalid JSON payload' }));
          }
        });
      });
    } else {
      socket.destroy();
    }
  });
}

async function handleRequest(req, res) {
  const rawUrl = req.url || '/';

  if (rawUrl === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, uptime: Math.round(process.uptime()) }));
    return;
  }

  if (rawUrl.startsWith('/api/') && req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  // 1. Tesseract traineddata endpoint
  if (rawUrl.startsWith('/api/tessdata/')) {
    try {
      let buf = null;
      if (fs.existsSync(BUNDLED_TESSDATA)) {
        buf = await fsp.readFile(BUNDLED_TESSDATA);
      } else {
        const cacheFile = path.join(TESSDATA_CACHE_DIR, 'eng.traineddata.gz');
        try {
          buf = await fsp.readFile(cacheFile);
        } catch {
          const upstream = await fetch(TESSDATA_UPSTREAM);
          if (!upstream.ok) {
            res.writeHead(upstream.status);
            res.end('Failed fetching tessdata');
            return;
          }
          buf = Buffer.from(await upstream.arrayBuffer());
          await fsp.mkdir(TESSDATA_CACHE_DIR, { recursive: true });
          await fsp.writeFile(cacheFile, buf).catch(() => {});
        }
      }
      res.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=2592000, immutable',
        'Content-Type': 'application/gzip',
      });
      res.end(buf);
      return;
    } catch {
      res.writeHead(500);
      res.end('Tessdata error');
      return;
    }
  }

  // 2. CORS-safe disk-cached Card Image Proxy
  if (rawUrl.startsWith('/api/card-image')) {
    try {
      const parsed = new URL(rawUrl, 'http://localhost');
      const target = parsed.searchParams.get('url');
      if (!target) {
        res.writeHead(400);
        res.end('Missing url param');
        return;
      }
      const targetUrl = new URL(target);
      if (!ALLOWED_IMAGE_HOSTS.has(targetUrl.hostname)) {
        res.writeHead(403);
        res.end('Host not permitted');
        return;
      }
      const ext = path.extname(targetUrl.pathname) || '.png';
      const hash = crypto.createHash('sha1').update(target).digest('hex');
      const cachePath = path.join(IMAGE_CACHE_DIR, `${hash}${ext}`);

      let buf;
      try {
        buf = await fsp.readFile(cachePath);
      } catch {
        const upstream = await fetch(target, {
          headers: { 'User-Agent': 'OPCardSort-Docker/1.0' },
        });
        if (!upstream.ok) {
          res.writeHead(upstream.status);
          res.end('Upstream image not found');
          return;
        }
        buf = Buffer.from(await upstream.arrayBuffer());
        await fsp.mkdir(IMAGE_CACHE_DIR, { recursive: true });
        await fsp.writeFile(cachePath, buf).catch(() => {});
      }

      res.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=604800, immutable',
        'Content-Type':
          ext.toLowerCase() === '.jpg' || ext.toLowerCase() === '.jpeg'
            ? 'image/jpeg'
            : 'image/png',
      });
      res.end(buf);
      return;
    } catch {
      res.writeHead(500);
      res.end('Image proxy error');
      return;
    }
  }

  // 2b. Chaotic Bag Inventory Server Persistence (/data/chaotic-bags.json)
  if (rawUrl.startsWith('/api/bags')) {
    const bagsFile = path.join(DATA_DIR, 'chaotic-bags.json');
    const jsonHeaders = {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    };

    if (req.method === 'GET') {
      try {
        const raw = await fsp.readFile(bagsFile, 'utf8');
        res.writeHead(200, jsonHeaders);
        res.end(JSON.stringify({ ok: true, state: JSON.parse(raw) }));
      } catch {
        res.writeHead(200, jsonHeaders);
        res.end(JSON.stringify({ ok: true, state: null }));
      }
      return;
    }

    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += String(c)));
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          void fsp
            .mkdir(DATA_DIR, { recursive: true })
            .then(() => fsp.writeFile(bagsFile, JSON.stringify(parsed)))
            .catch(() => {});
          res.writeHead(200, jsonHeaders);
          res.end(JSON.stringify({ ok: true }));
        } catch {
          res.writeHead(400, jsonHeaders);
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
        }
      });
      return;
    }
  }

  // 3. Hardware Status & Route HTTP API
  if (rawUrl.startsWith('/api/hardware/status') && req.method === 'GET') {
    const totalClients = wsServers.reduce((n, w) => n + w.clients.size, 0);
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(
      JSON.stringify({
        ok: true,
        bridge: 'opcardsort-docker-server',
        serialConnected: Boolean(serialStream),
        serialDevice: SERIAL_DEV || null,
        wsClients: totalClients,
        recentCommands: recentCommands.slice(0, 10),
      })
    );
    return;
  }

  if (rawUrl.startsWith('/api/hardware/route') && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += String(c)));
    req.on('end', () => {
      const headers = {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      };
      try {
        const payload = JSON.parse(body || '{}');
        const cmd = String(payload.cmd || 'ROUTE');
        if (cmd === 'ROUTE') {
          const binNum = Number(payload.bin);
          if (!Number.isInteger(binNum) || binNum < 1) {
            res.writeHead(400, headers);
            res.end(JSON.stringify({ ok: false, error: 'bin must be integer >= 1' }));
            return;
          }
          forwardToSerial('ROUTE', binNum, payload.cardId);
          const event = {
            type: 'ACK',
            cmd: 'ROUTE',
            bin: binNum,
            binLabel: payload.binLabel ?? '',
            cardId: payload.cardId ?? '',
            ts: Date.now(),
          };
          recentCommands.unshift(event);
          if (recentCommands.length > 50) recentCommands.pop();
          broadcastWs(event);
          res.writeHead(200, headers);
          res.end(JSON.stringify({ ok: true, ...event }));
          return;
        }
        forwardToSerial(cmd);
        res.writeHead(200, headers);
        res.end(JSON.stringify({ ok: true, type: 'ACK', cmd, ts: Date.now() }));
      } catch {
        res.writeHead(400, headers);
        res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
      }
    });
    return;
  }

  // 4. Static SPA Assets from ./dist
  const cleanPath = decodeURIComponent(rawUrl.split('?')[0]);
  let filePath = path.join(DIST_DIR, cleanPath === '/' ? 'index.html' : cleanPath);
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  let stat = null;
  try {
    stat = await fsp.stat(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = await fsp.stat(filePath);
    }
  } catch {
    // SPA fallback to index.html for client routes
    filePath = path.join(DIST_DIR, 'index.html');
    try {
      stat = await fsp.stat(filePath);
    } catch {
      res.writeHead(404);
      res.end('Frontend build not found — run npm run build first');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const isImmutableAsset = cleanPath.startsWith('/assets/');
  const cacheControl = isImmutableAsset
    ? 'public, max-age=31536000, immutable'
    : ext === '.html'
      ? 'no-cache'
      : 'public, max-age=3600';

  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const rawBuf = await fsp.readFile(filePath);

  if (COMPRESSIBLE_EXTS.has(ext) && acceptEncoding.includes('gzip') && rawBuf.length > 1024) {
    const gz = zlib.gzipSync(rawBuf);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Encoding': 'gzip',
      'Cache-Control': cacheControl,
      Vary: 'Accept-Encoding',
    });
    res.end(gz);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  });
  res.end(rawBuf);
}

function ensureTlsCredentials() {
  const customCert = process.env.TLS_CERT_FILE;
  const customKey = process.env.TLS_KEY_FILE;
  if (customCert && customKey && fs.existsSync(customCert) && fs.existsSync(customKey)) {
    return {
      cert: fs.readFileSync(customCert),
      key: fs.readFileSync(customKey),
      source: 'custom',
    };
  }
  if (!ENABLE_SELF_SIGNED_HTTPS) return null;

  fs.mkdirSync(CERT_DIR, { recursive: true });
  const certPath = path.join(CERT_DIR, 'selfsigned.crt');
  const keyPath = path.join(CERT_DIR, 'selfsigned.key');

  if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
    const hostHint = process.env.PUBLIC_HOST || 'localhost';
    const sanEntries = ['DNS:localhost', 'IP:127.0.0.1'];
    if (/^\d+\.\d+\.\d+\.\d+$/.test(hostHint)) {
      sanEntries.push(`IP:${hostHint}`);
    } else if (hostHint !== 'localhost') {
      sanEntries.push(`DNS:${hostHint}`);
    }
    console.log(`[HTTPS] Generating self-signed TLS certificate (${sanEntries.join(', ')})...`);
    execFileSync('openssl', [
      'req',
      '-x509',
      '-nodes',
      '-newkey',
      'rsa:2048',
      '-days',
      '825',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-subj',
      `/CN=${hostHint}`,
      '-addext',
      `subjectAltName=${sanEntries.join(',')}`,
    ]);
  }

  return {
    cert: fs.readFileSync(certPath),
    key: fs.readFileSync(keyPath),
    source: 'self-signed',
  };
}

const httpServer = http.createServer((req, res) => {
  void handleRequest(req, res);
});
attachWebSocketUpgrade(httpServer);

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`[OPCardSort] HTTP server listening on http://0.0.0.0:${PORT}`);
});

const tlsCreds = ensureTlsCredentials();
if (tlsCreds) {
  const httpsServer = https.createServer(
    { cert: tlsCreds.cert, key: tlsCreds.key },
    (req, res) => {
      void handleRequest(req, res);
    }
  );
  attachWebSocketUpgrade(httpsServer);
  httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
    console.log(
      `[OPCardSort] HTTPS server (${tlsCreds.source}) listening on https://0.0.0.0:${HTTPS_PORT}`
    );
  });
}
