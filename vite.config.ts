import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Http2SecureServer } from 'node:http2';
import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { WebSocketServer, WebSocket } from 'ws';

const ALLOWED_IMAGE_HOSTS = new Set([
  'en.onepiece-cardgame.com',
  'www.onepiece-cardgame.com',
  'asia-en.onepiece-cardgame.com',
  'optcgapi.com',
  'www.optcgapi.com',
]);

const IMAGE_CACHE_DIR = path.resolve(process.cwd(), '.cache/card-images');
const TESSDATA_CACHE_DIR = path.resolve(process.cwd(), '.cache/tessdata');
const TESSDATA_UPSTREAM =
  'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz';

function attachBridgeEndpoints(
  middlewares: Connect.Server,
  httpServer: Server | Http2SecureServer | null
) {
  const recentCommands: Array<Record<string, unknown>> = [];
  let wss: WebSocketServer | null = null;

  const broadcast = (msg: Record<string, unknown>) => {
    if (!wss) return;
    const raw = JSON.stringify(msg);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    }
  };

  if (httpServer) {
    wss = new WebSocketServer({ noServer: true });
    httpServer.on('upgrade', (req, socket, head) => {
      if (req.url?.startsWith('/api/hardware/ws')) {
        wss?.handleUpgrade(req, socket, head, (ws) => {
          wss?.emit('connection', ws, req);
          ws.send(
            JSON.stringify({
              type: 'HELLO',
              bridge: 'opcardsort-vite-bridge',
              ts: Date.now(),
              ready: true,
            })
          );
          ws.on('message', (data) => {
            try {
              const parsed = JSON.parse(String(data)) as Record<string, unknown>;
              const cmd = String(parsed.cmd || '');
              if (cmd === 'ROUTE') {
                const binNum = Number(parsed.bin);
                if (!Number.isInteger(binNum) || binNum < 1) {
                  ws.send(JSON.stringify({ type: 'ERROR', message: 'bin must be integer >= 1' }));
                  return;
                }
                const ack = {
                  type: 'ACK',
                  cmd: 'ROUTE',
                  bin: binNum,
                  binLabel: parsed.binLabel ?? '',
                  cardId: parsed.cardId ?? '',
                  latencyMs: 14,
                  ts: Date.now(),
                };
                recentCommands.unshift(ack);
                if (recentCommands.length > 50) recentCommands.pop();
                broadcast(ack);
              } else if (cmd === 'HOME' || cmd === 'PING' || cmd === 'FEED') {
                ws.send(JSON.stringify({ type: 'ACK', cmd, latencyMs: 8, ts: Date.now() }));
              } else {
                ws.send(JSON.stringify({ type: 'ERROR', message: `Unsupported cmd: ${cmd}` }));
              }
            } catch {
              ws.send(JSON.stringify({ type: 'ERROR', message: 'Invalid JSON payload' }));
            }
          });
        });
      }
    });
  }

  middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
    const rawUrl = req.url || '';

    if (rawUrl.startsWith('/api/') && req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.end();
      return;
    }

    // 1. Disk-cached Tesseract English traineddata proxy
    if (rawUrl.startsWith('/api/tessdata/')) {
      try {
        const localPkgFile = path.resolve(
          process.cwd(),
          'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'
        );
        const cacheFile = path.join(TESSDATA_CACHE_DIR, 'eng.traineddata.gz');
        let buf: Buffer;
        try {
          buf = await fs.readFile(localPkgFile);
        } catch {
          try {
            buf = await fs.readFile(cacheFile);
          } catch {
            const upstream = await fetch(TESSDATA_UPSTREAM);
            if (!upstream.ok) {
              res.statusCode = upstream.status;
              res.end('Failed fetching tessdata');
              return;
            }
            buf = Buffer.from(await upstream.arrayBuffer());
            await fs.mkdir(TESSDATA_CACHE_DIR, { recursive: true });
            await fs.writeFile(cacheFile, buf).catch(() => {});
          }
        }
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
        res.setHeader('Content-Type', 'application/gzip');
        res.end(buf);
        return;
      } catch {
        res.statusCode = 500;
        res.end('Tessdata proxy error');
        return;
      }
    }

    // 2. CORS-safe Card Image Proxy + Disk Cache
    if (rawUrl.startsWith('/api/card-image')) {
      try {
        const parsed = new URL(rawUrl, 'http://localhost');
        const target = parsed.searchParams.get('url');
        if (!target) {
          res.statusCode = 400;
          res.end('Missing url param');
          return;
        }
        const targetUrl = new URL(target);
        if (!ALLOWED_IMAGE_HOSTS.has(targetUrl.hostname)) {
          res.statusCode = 403;
          res.end('Host not permitted');
          return;
        }

        const ext = path.extname(targetUrl.pathname) || '.png';
        const hash = crypto.createHash('sha1').update(target).digest('hex');
        const cachePath = path.join(IMAGE_CACHE_DIR, `${hash}${ext}`);

        let buf: Buffer;
        try {
          buf = await fs.readFile(cachePath);
        } catch {
          const upstream = await fetch(target, {
            headers: { 'User-Agent': 'OPCardSort/1.0' },
          });
          if (!upstream.ok) {
            res.statusCode = upstream.status;
            res.end('Upstream image not found');
            return;
          }
          buf = Buffer.from(await upstream.arrayBuffer());
          await fs.mkdir(IMAGE_CACHE_DIR, { recursive: true });
          await fs.writeFile(cachePath, buf).catch(() => {});
        }

        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        res.setHeader(
          'Content-Type',
          ext.toLowerCase() === '.jpg' || ext.toLowerCase() === '.jpeg'
            ? 'image/jpeg'
            : 'image/png'
        );
        res.end(buf);
        return;
      } catch {
        res.statusCode = 500;
        res.end('Image proxy error');
        return;
      }
    }

    // 2b. Chaotic Bag Inventory Server Persistence (.cache/chaotic-bags.json)
    if (rawUrl.startsWith('/api/bags')) {
      const bagsFile = path.resolve(process.cwd(), '.cache/chaotic-bags.json');
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Access-Control-Allow-Origin', '*');

      if (req.method === 'GET') {
        try {
          const raw = await fs.readFile(bagsFile, 'utf8');
          res.end(JSON.stringify({ ok: true, state: JSON.parse(raw) }));
        } catch {
          res.end(JSON.stringify({ ok: true, state: null }));
        }
        return;
      }

      if (req.method === 'POST') {
        let body = '';
        req.on('data', (chunk) => {
          body += String(chunk);
        });
        req.on('end', () => {
          try {
            const parsed = JSON.parse(body || '{}') as Record<string, unknown>;
            void fs
              .mkdir(path.dirname(bagsFile), { recursive: true })
              .then(() => fs.writeFile(bagsFile, JSON.stringify(parsed)))
              .catch(() => {});
            res.end(JSON.stringify({ ok: true }));
          } catch {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
          }
        });
        return;
      }
    }

    // 3. DIY Hardware HTTP Status & Route Endpoints
    if (rawUrl.startsWith('/api/hardware/status') && req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.end(
        JSON.stringify({
          ok: true,
          bridge: 'opcardsort-http-ws-bridge',
          wsClients: wss ? wss.clients.size : 0,
          recentCommands: recentCommands.slice(0, 10),
        })
      );
      return;
    }

    if (rawUrl.startsWith('/api/hardware/route') && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => {
        body += String(chunk);
      });
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Access-Control-Allow-Origin', '*');
        try {
          const payload = JSON.parse(body || '{}') as Record<string, unknown>;
          const cmd = String(payload.cmd || 'ROUTE');
          if (cmd === 'ROUTE') {
            const binNum = Number(payload.bin);
            if (!Number.isInteger(binNum) || binNum < 1) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: 'bin must be integer >= 1' }));
              return;
            }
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
            broadcast(event);
            res.end(JSON.stringify({ ok: true, ...event }));
            return;
          }
          const ack = { type: 'ACK', cmd, ts: Date.now() };
          res.end(JSON.stringify({ ok: true, ...ack }));
        } catch {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
        }
      });
      return;
    }

    next();
  });
}

function opCardSortServerPlugin(): Plugin {
  return {
    name: 'opcardsort-local-bridge',
    configureServer(server) {
      attachBridgeEndpoints(server.middlewares, server.httpServer);
    },
    configurePreviewServer(server) {
      attachBridgeEndpoints(server.middlewares, server.httpServer);
    },
  };
}

export default defineConfig({
  plugins: [react(), opCardSortServerPlugin()],
  server: {
    allowedHosts: true,
  },
  preview: {
    allowedHosts: true,
  },
});
