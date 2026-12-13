'use strict';
// Minimal WebSocket server (RFC 6455, text frames only) so the bridge has no dependencies.

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 64 * 1024;

class Socket extends EventEmitter {
  constructor(sock) {
    super();
    this.sock = sock;
    this.buf = Buffer.alloc(0);
    this.parts = [];
    this.open = true;
    sock.setNoDelay(true);
    sock.on('data', (d) => this.onData(d));
    sock.on('close', () => this.closed());
    sock.on('error', () => this.closed());
  }

  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      const f = parseFrame(this.buf);
      if (!f) return;
      if (f.error) return this.close(1009);
      this.buf = this.buf.subarray(f.size);
      this.onFrame(f);
    }
  }

  onFrame({ fin, op, payload }) {
    if (op === 0x8) return this.close();
    if (op === 0x9) return this.frame(0xa, payload);
    if (op === 0xa) return;
    if (op === 0x1 || op === 0x2 || op === 0x0) {
      this.parts.push(payload);
      const total = this.parts.reduce((n, p) => n + p.length, 0);
      if (total > MAX_MESSAGE) return this.close(1009);
      if (!fin) return;
      const msg = Buffer.concat(this.parts).toString('utf8');
      this.parts = [];
      this.emit('message', msg);
    }
  }

  send(text) {
    if (this.open) this.frame(0x1, Buffer.from(text, 'utf8'));
  }

  frame(op, payload) {
    const n = payload.length;
    let head;
    if (n < 126) head = Buffer.from([0x80 | op, n]);
    else if (n < 65536) {
      head = Buffer.alloc(4);
      head[0] = 0x80 | op;
      head[1] = 126;
      head.writeUInt16BE(n, 2);
    } else {
      head = Buffer.alloc(10);
      head[0] = 0x80 | op;
      head[1] = 127;
      head.writeBigUInt64BE(BigInt(n), 2);
    }
    this.sock.write(Buffer.concat([head, payload]));
  }

  close(code = 1000) {
    if (!this.open) return;
    const b = Buffer.alloc(2);
    b.writeUInt16BE(code);
    try {
      this.frame(0x8, b);
    } catch {}
    this.sock.end();
    this.closed();
  }

  closed() {
    if (!this.open) return;
    this.open = false;
    this.sock.destroy();
    this.emit('close');
  }
}

function parseFrame(b) {
  if (b.length < 2) return null;
  const fin = !!(b[0] & 0x80);
  const op = b[0] & 0x0f;
  const masked = !!(b[1] & 0x80);
  let n = b[1] & 0x7f;
  let pos = 2;
  if (n === 126) {
    if (b.length < 4) return null;
    n = b.readUInt16BE(2);
    pos = 4;
  } else if (n === 127) {
    if (b.length < 10) return null;
    const big = b.readBigUInt64BE(2);
    if (big > BigInt(MAX_MESSAGE)) return { error: true };
    n = Number(big);
    pos = 10;
  }
  if (n > MAX_MESSAGE) return { error: true };
  const mask = masked ? b.subarray(pos, pos + 4) : null;
  if (masked) pos += 4;
  if (b.length < pos + n) return null;
  const payload = Buffer.from(b.subarray(pos, pos + n));
  if (mask) for (let i = 0; i < n; i++) payload[i] ^= mask[i & 3];
  return { fin, op, payload, size: pos + n };
}

// Attach to an http.Server; calls onConnection(socket, req) for upgrades on `path`.
function attach(server, path, onConnection) {
  server.on('upgrade', (req, sock) => {
    const url = new URL(req.url, 'http://x');
    const key = req.headers['sec-websocket-key'];
    if (url.pathname !== path || !key || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      sock.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    sock.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    onConnection(new Socket(sock), req);
  });
}

module.exports = { attach, Socket };
