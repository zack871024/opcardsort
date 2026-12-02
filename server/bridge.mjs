#!/usr/bin/env node
/**
 * OPCardSort Standalone DIY Hardware Bridge (for Raspberry Pi / Store Mini-PC)
 * Bridges WebSocket & HTTP commands from the mobile phone camera web app to
 * local GPIO / USB Serial (ESP32 / Arduino / Pico stepper & servo controllers).
 *
 * Usage:
 *   PORT=8787 SERIAL_DEV=/dev/ttyUSB0 node server/bridge.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = Number(process.env.PORT || 8787);
const SERIAL_DEV = process.env.SERIAL_DEV || '';

let serialStream = null;
if (SERIAL_DEV && fs.existsSync(SERIAL_DEV)) {
  serialStream = fs.createWriteStream(SERIAL_DEV, { flags: 'a' });
  console.log(`[Hardware Bridge] Connected to serial device ${SERIAL_DEV}`);
}

function forwardToMicrocontroller(cmdObj) {
  const line = `SORT BIN:${cmdObj.bin} ID:${cmdObj.cardId || 'UNKNOWN'}\n`;
  if (serialStream) {
    serialStream.write(line);
  }
  console.log(`[Sorter Chute] -> ${line.trim()} (${cmdObj.binLabel || ''})`);
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.url?.startsWith('/api/hardware/status') && req.method === 'GET') {
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        ok: true,
        bridge: 'opcardsort-standalone-bridge',
        serialConnected: Boolean(serialStream),
        serialDevice: SERIAL_DEV || null,
      })
    );
    return;
  }

  if (req.url?.startsWith('/api/hardware/route') && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += String(c)));
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        forwardToMicrocontroller(data);
        const ack = { ok: true, type: 'ACK', cmd: 'ROUTE', bin: data.bin, cardId: data.cardId, ts: Date.now() };
        broadcast(ack);
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(ack));
      } catch {
        res.statusCode = 400;
        res.end(JSON.stringify({ ok: false, error: 'Malformed JSON' }));
      }
    });
    return;
  }

  res.statusCode = 404;
  res.end('Not found');
});

const wss = new WebSocketServer({ server, path: '/api/hardware/ws' });

function broadcast(msg) {
  const str = JSON.stringify(msg);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(str);
  }
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'HELLO', bridge: 'opcardsort-standalone-bridge', ts: Date.now() }));
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (msg.cmd === 'ROUTE') {
        forwardToMicrocontroller(msg);
        broadcast({ type: 'ACK', cmd: 'ROUTE', bin: msg.bin, cardId: msg.cardId, ts: Date.now() });
      } else {
        ws.send(JSON.stringify({ type: 'ACK', cmd: msg.cmd, ts: Date.now() }));
      }
    } catch {
      ws.send(JSON.stringify({ type: 'ERROR', message: 'Malformed JSON' }));
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`OPCardSort DIY Hardware Bridge listening on http://0.0.0.0:${PORT}`);
  console.log(`  WebSocket: ws://0.0.0.0:${PORT}/api/hardware/ws`);
  console.log(`  HTTP POST: http://0.0.0.0:${PORT}/api/hardware/route`);
});
