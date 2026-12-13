'use strict';
// HTTP + WebSocket front end. Each browser tab is tied to one emulated player by an id
// it keeps in localStorage, so a reload or a locked phone picks up the same seat.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const ws = require('./ws');

const PUBLIC = path.join(__dirname, '..', 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};
// Keep a player's seat this long after their last browser tab goes away.
const GRACE_MS = 5 * 60 * 1000;

function createServer(bridge, opts = {}) {
  const log = opts.log || (() => {});
  const grace = opts.graceMs ?? GRACE_MS;
  const sessions = new Map(); // player id -> { sockets: Set, timer }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/status') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(
        JSON.stringify({
          consoles: bridge.consoleList(),
          players: [...bridge.players.values()].map((p) => ({ name: p.name, state: p.state, slot: p.slot })),
        }),
      );
      return;
    }
    let file = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    if (!file || file.endsWith('/')) file += 'index.html';
    const full = path.join(PUBLIC, file);
    if (!full.startsWith(PUBLIC + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(full, (err, data) => {
      if (err) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
        return;
      }
      res.writeHead(200, {
        'content-type': TYPES[path.extname(full)] || 'application/octet-stream',
        'cache-control': 'no-cache',
      });
      res.end(data);
    });
  });

  const everyone = new Set();
  bridge.on('consoles', (list) => {
    const msg = JSON.stringify({ t: 'consoles', consoles: list });
    for (const s of everyone) s.send(msg);
  });

  ws.attach(server, '/ws', (sock) => {
    everyone.add(sock);
    let id = null;
    let player = null;
    const send = (o) => sock.send(JSON.stringify(o));
    const onState = (state) => send({ t: 'state', state });

    send({ t: 'consoles', consoles: bridge.consoleList() });

    sock.on('message', (text) => {
      let m;
      try {
        m = JSON.parse(text);
      } catch {
        return;
      }
      if (!m || typeof m.t !== 'string') return;
      if (m.t === 'hello') {
        if (player) return;
        id = typeof m.id === 'string' && /^[\w-]{8,64}$/.test(m.id) ? m.id : null;
        if (!id) return send({ t: 'error', message: 'bad id' });
        player = bridge.player(id);
        let s = sessions.get(id);
        if (!s) sessions.set(id, (s = { sockets: new Set(), timer: null }));
        clearTimeout(s.timer);
        s.sockets.add(sock);
        player.on('state', onState);
        onState(player.snapshot());
        return;
      }
      if (!player) return;
      try {
        handle(player, m);
      } catch (err) {
        send({ t: 'error', message: err.message });
      }
    });

    sock.on('close', () => {
      everyone.delete(sock);
      if (!player) return;
      player.off('state', onState);
      const s = sessions.get(id);
      if (!s) return;
      s.sockets.delete(sock);
      if (s.sockets.size === 0) {
        s.timer = setTimeout(() => {
          sessions.delete(id);
          log(`${player.name}: no browser for ${Math.round(grace / 1000)}s, leaving`);
          bridge.removePlayer(id);
        }, grace);
        s.timer.unref?.();
      }
    });
  });

  server.on('close', () => {
    for (const s of sessions.values()) clearTimeout(s.timer);
  });
  return server;
}

function handle(player, m) {
  switch (m.t) {
    case 'join':
      player.join({ name: m.name, slot: m.slot, console: m.console });
      break;
    case 'leave':
      player.leave();
      break;
    case 'move':
      player.move(!!m.touching, m.x, m.y, m.aspect);
      break;
    case 'takeover':
      player.takeover();
      break;
    case 'choose':
      player.choose(m.kind, Number(m.id));
      break;
    case 'agendaAck':
      player.acknowledgeAgenda();
      break;
    case 'syncAck':
      player.acknowledgeSync();
      break;
    case 'pause':
      player.pause(!!m.paused);
      break;
  }
}

module.exports = { createServer };
