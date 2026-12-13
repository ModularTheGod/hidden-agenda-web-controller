'use strict';
// A stand-in for the game's FSocketListener, for tests and for trying the web UI
// without a PlayStation. It follows the console code path as read from libUE4.so;
// it is not a capture of a real console.

const dgram = require('node:dgram');
const { EventEmitter } = require('node:events');
const { PROTOCOL_VERSION, MAX_SLOTS, Type, encode, decode } = require('./protocol');

const COLOURS = [
  { r: 0.9, g: 0.1, b: 0.1, a: 1 },
  { r: 0.1, g: 0.4, b: 0.9, a: 1 },
  { r: 0.1, g: 0.8, b: 0.2, a: 1 },
  { r: 0.9, g: 0.8, b: 0.1, a: 1 },
  { r: 0.7, g: 0.2, b: 0.9, a: 1 },
  { r: 1.0, g: 0.5, b: 0.1, a: 1 },
];

class FakeConsole extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.host = opts.host || '127.0.0.1';
    this.consolePort = opts.consolePort ?? 18890;
    this.slotBase = opts.slotBase ?? this.consolePort + 1;
    this.clientPort = opts.clientPort ?? 8890;
    this.discovery = opts.discovery || { address: '127.0.0.1', port: 8889 };
    this.name = opts.name || 'Fake PS5';
    this.broadcastMs = opts.broadcastMs ?? 1000;
    this.timeoutMs = opts.timeoutMs ?? 5000;
    this.slots = COLOURS.slice(0, MAX_SLOTS).map((colour, i) => ({
      index: i,
      colour,
      connected: false,
      name: '',
      connectionId: '',
      address: null,
      lastHeard: 0,
      ready: false,
      moves: [],
      received: [],
    }));
    this.timers = [];
  }

  async start() {
    this.main = await bind(this.consolePort, this.host);
    this.main.on('message', (m, r) => this.onMain(m, r));
    for (const s of this.slots) {
      s.sock = await bind(this.slotBase + s.index, this.host);
      s.sock.on('message', (m, r) => this.onSlot(s, m, r));
    }
    this.timers.push(setInterval(() => this.tick(), 250));
    if (this.broadcastMs) {
      this.broadcast();
      this.timers.push(setInterval(() => this.broadcast(), this.broadcastMs));
    }
  }

  async stop() {
    for (const t of this.timers) clearInterval(t);
    const socks = [this.main, ...this.slots.map((s) => s.sock)].filter(Boolean);
    await Promise.all(socks.map((s) => new Promise((r) => s.close(r))));
  }

  presence() {
    return encode(Type.BROADCAST, {
      version: PROTOCOL_VERSION,
      serverName: this.name,
      sessionName: '',
      slots: this.slots.map((s) => ({
        colour: s.colour,
        available: s.connected ? 0 : 1,
        playerName: s.name,
        connectionId: s.connectionId,
      })),
      accepting: 1,
    });
  }

  broadcast() {
    this.main.send(this.presence(), this.discovery.port, this.discovery.address);
  }

  onMain(msg, rinfo) {
    const p = decode(msg);
    if (!p || !p.data) return;
    if (p.type === Type.PING) {
      this.main.send(this.presence(), this.discovery.port, rinfo.address);
    } else if (p.type === Type.CONNECT) {
      this.connect(p.data, rinfo);
    }
  }

  // ResolveNewClientConnect: same connection id gets its old slot back, otherwise the
  // requested slot if it is free.
  connect(d, rinfo) {
    let slot = this.slots.find((s) => s.connected && s.connectionId === d.connectionId);
    if (!slot) {
      slot = this.slots[d.slot];
      if (!slot || slot.connected) return this.emit('rejected', d);
    }
    Object.assign(slot, {
      connected: true,
      name: d.playerName,
      connectionId: d.connectionId,
      address: rinfo.address,
      lastHeard: Date.now(),
      ready: false,
    });
    const hs = encode(Type.HANDSHAKE, { slot: slot.index, serverPort: this.slotBase + slot.index, colour: slot.colour });
    this.main.send(hs, this.clientPort, rinfo.address);
    this.emit('connect', slot);
  }

  onSlot(slot, msg) {
    const p = decode(msg);
    if (!p || !slot.connected) return;
    slot.lastHeard = Date.now();
    slot.received.push(p);
    const d = p.data || {};
    switch (p.type) {
      case Type.INITIAL_DATA:
        slot.ready = true;
        slot.icon = d.playerIcon;
        this.send(slot.index, Type.INITIAL_SETUP, { takeoverCredits: 1, language: 'en' });
        this.emit('ready', slot);
        break;
      case Type.MOVEMENT:
        slot.moves.push(d);
        if (slot.moves.length > 200) slot.moves.shift();
        break;
      case Type.PAUSE_REQUEST:
        this.send(slot.index, Type.PAUSE_RESPONSE, { status: d.paused });
        break;
      case Type.QUIT_REQUEST:
        this.send(slot.index, Type.QUIT_RESPONSE, { requestId: d.requestId });
        this.drop(slot);
        break;
    }
    this.emit('packet', slot, p);
  }

  send(index, type, data) {
    const s = this.slots[index];
    if (!s.connected) return false;
    s.sock.send(encode(type, data), this.clientPort, s.address);
    return true;
  }

  drop(slot) {
    slot.connected = false;
    slot.name = '';
    slot.connectionId = '';
    slot.ready = false;
    this.emit('drop', slot);
  }

  tick() {
    const now = Date.now();
    for (const s of this.slots) {
      if (!s.connected) continue;
      if (now - s.lastHeard > this.timeoutMs) this.drop(s);
      else if (!s.lastBeat || now - s.lastBeat >= 1000) {
        s.lastBeat = now;
        this.send(s.index, Type.HEARTBEAT);
      }
    }
  }
}

function bind(port, host) {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.once('error', reject);
    s.bind(port, host, () => {
      s.removeListener('error', reject);
      s.setBroadcast(true);
      resolve(s);
    });
  });
}

module.exports = { FakeConsole };
