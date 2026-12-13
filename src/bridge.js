'use strict';
// Emulates one or more Hidden Agenda companion apps on a single machine.
// The console sends every player's packets to <our ip>:8890, from the per-slot
// socket it opened for that player (8891 + slot), so the source port tells us
// which player a packet is for. The handshake comes from the connect port and
// is matched on the slot it carries.

const dgram = require('node:dgram');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { PORTS, PROTOCOL_VERSION, NONE, Type, encode, decode } = require('./protocol');

const HEARTBEAT_MS = 1000;
const RESEND_MS = 1000;
const TIMEOUT_MS = 5000;
const CONSOLE_STALE_MS = 10000;
const CONNECT_ATTEMPTS = 15;

// Virtual phone screen the touch pad is mapped onto (portrait, UIScaleRule=ShortestSide).
const SCREEN = { width: 1080, height: 1920, dpiScale: 1 };

const LOGBOOK_ACK = {
  [Type.LOGBOOK_1]: Type.LOGBOOK_1_ACK,
  [Type.LOGBOOK_2]: Type.LOGBOOK_2_ACK,
  [Type.LOGBOOK_3]: Type.LOGBOOK_3_ACK,
};

class Bridge extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.ports = { ...PORTS, ...(opts.ports || {}) };
    this.consoleHost = opts.consoleHost || null;
    this.broadcastAddress = opts.broadcastAddress || null;
    this.log = opts.log || (() => {});
    this.consoles = new Map(); // address -> { address, info, lastSeen }
    this.players = new Map(); // key -> Player
    this.timers = [];
  }

  async start() {
    this.discovery = await bind(this.ports.discovery);
    this.client = await bind(this.ports.client);
    this.discovery.on('message', (msg, rinfo) => this.onDiscovery(msg, rinfo));
    this.client.on('message', (msg, rinfo) => this.onClient(msg, rinfo));
    this.timers.push(setInterval(() => this.tick(), 250));
    this.ping();
    this.timers.push(setInterval(() => this.ping(), 2000));
  }

  async stop() {
    for (const t of this.timers) clearInterval(t);
    await Promise.all([this.discovery, this.client].filter(Boolean).map((s) => new Promise((r) => s.close(r))));
  }

  // The console answers PING with its presence packet, sent to our discovery port.
  ping() {
    const pkt = encode(Type.PING);
    if (this.consoleHost) this.client.send(pkt, this.ports.console, this.consoleHost);
    if (this.broadcastAddress) this.client.send(pkt, this.ports.console, this.broadcastAddress);
  }

  onDiscovery(msg, rinfo) {
    const p = decode(msg);
    if (!p || p.type !== Type.BROADCAST || !p.data) return;
    if (p.data.version !== PROTOCOL_VERSION) {
      this.log(`ignoring presence from ${rinfo.address}: version ${p.data.version}`);
      return;
    }
    const known = this.consoles.has(rinfo.address);
    this.consoles.set(rinfo.address, { address: rinfo.address, info: p.data, lastSeen: Date.now() });
    if (!known) this.log(`found console ${p.data.serverName || '?'} at ${rinfo.address}`);
    this.emit('consoles', this.consoleList());
  }

  consoleList() {
    return [...this.consoles.values()].map((c) => ({
      address: c.address,
      serverName: c.info.serverName,
      sessionName: c.info.sessionName,
      accepting: c.info.accepting,
      slots: c.info.slots.map((s, i) => ({
        slot: i,
        available: !!s.available,
        playerName: s.playerName,
        colour: s.colour,
        mine: [...this.players.values()].some((pl) => pl.connectionId === s.connectionId && s.connectionId),
      })),
    }));
  }

  onClient(msg, rinfo) {
    const p = decode(msg);
    if (!p) return;
    if (p.type === Type.BROADCAST) return this.onDiscovery(msg, rinfo);
    let player = null;
    if (p.type === Type.HANDSHAKE && p.data) {
      const waiting = [...this.players.values()].filter((pl) => pl.state === 'connecting' && pl.consoleAddress === rinfo.address);
      player = waiting.find((pl) => pl.requestedSlot === p.data.slot) || waiting[0];
    } else {
      for (const pl of this.players.values()) {
        if (pl.consoleAddress === rinfo.address && pl.serverPort === rinfo.port) player = pl;
      }
    }
    if (!player) {
      this.log(`unrouted ${p.name} from ${rinfo.address}:${rinfo.port}`);
      return;
    }
    player.receive(p);
  }

  tick() {
    const now = Date.now();
    let changed = false;
    for (const [addr, c] of this.consoles) {
      if (now - c.lastSeen > CONSOLE_STALE_MS) {
        this.consoles.delete(addr);
        changed = true;
      }
    }
    if (changed) this.emit('consoles', this.consoleList());
    for (const p of this.players.values()) p.tick(now);
  }

  pickConsole(address) {
    if (address) return address;
    if (this.consoles.size >= 1) return [...this.consoles.keys()][0];
    return this.consoleHost;
  }

  player(key) {
    let p = this.players.get(key);
    if (!p) {
      p = new Player(this, key);
      this.players.set(key, p);
    }
    return p;
  }

  removePlayer(key) {
    const p = this.players.get(key);
    if (!p) return;
    p.leave();
    this.players.delete(key);
  }

  sendTo(address, port, type, data) {
    this.client.send(encode(type, data), port, address);
  }
}

class Player extends EventEmitter {
  constructor(bridge, key) {
    super();
    this.bridge = bridge;
    this.key = key;
    const h = crypto.createHash('sha256').update(String(key)).digest();
    this.guid = [0, 4, 8, 12].map((o) => h.readUInt32LE(o));
    this.connectionId = h.toString('hex').slice(0, 32).toUpperCase();
    this.name = 'Player';
    this.icon = 0;
    this.requestedSlot = 0;
    this.reset();
  }

  reset() {
    this.state = 'idle';
    this.consoleAddress = null;
    this.serverPort = null;
    this.slot = null;
    this.colour = null;
    this.setupReceived = false;
    this.lastHeard = 0;
    this.lastHeartbeat = 0;
    this.lastConnect = 0;
    this.lastInitial = 0;
    this.connectAttempts = 0;
    this.lastMoveTicks = 0;
    this.quitId = 0;
    this.view = {
      status: null,
      setup: null,
      agenda: null,
      agendaAcked: false,
      predictions: null,
      roles: null,
      trust: null,
      sync: null,
      pause: null,
      gameId: null,
      gameEnded: false,
      logbook: {},
      transitions: 0,
    };
    this.chosen = { predictions: null, roles: null, trust: null };
  }

  join({ name, slot, icon, console: address }) {
    const target = this.bridge.pickConsole(address);
    if (!target) throw new Error('No console found yet. Start Hidden Agenda on the PS5 first.');
    this.name = String(name || 'Player').slice(0, 24);
    this.icon = Number(icon) >>> 0;
    this.requestedSlot = Number(slot) || 0;
    this.reset();
    this.consoleAddress = target;
    this.state = 'connecting';
    this.sendConnect();
    this.changed();
  }

  leave() {
    if (this.state === 'connected') this.send(Type.QUIT_REQUEST, { requestId: ++this.quitId });
    this.reset();
    this.changed();
  }

  sendConnect() {
    this.lastConnect = Date.now();
    this.connectAttempts++;
    const [guidA, guidB, guidC, guidD] = this.guid;
    this.bridge.sendTo(this.consoleAddress, this.bridge.ports.console, Type.CONNECT, {
      guidA,
      guidB,
      guidC,
      guidD,
      playerName: this.name,
      slot: this.requestedSlot,
      connectionId: this.connectionId,
    });
  }

  send(type, data) {
    if (!this.serverPort) return;
    this.bridge.sendTo(this.consoleAddress, this.serverPort, type, data);
  }

  tick(now) {
    if (this.state === 'connecting' && now - this.lastConnect >= RESEND_MS) {
      if (this.connectAttempts >= CONNECT_ATTEMPTS) {
        this.state = 'failed';
        this.error = 'The console did not answer. Is that seat free and the game on the join screen?';
        this.changed();
        return;
      }
      this.sendConnect();
    }
    if (this.state !== 'connected') return;
    if (now - this.lastHeartbeat >= HEARTBEAT_MS) {
      this.lastHeartbeat = now;
      this.send(Type.HEARTBEAT);
    }
    if (!this.setupReceived && now - this.lastInitial >= RESEND_MS) {
      this.lastInitial = now;
      this.send(Type.INITIAL_DATA, { playerIcon: this.icon, playerName: this.name });
    }
    if (now - this.lastHeard > TIMEOUT_MS) {
      // Same connection id, so the console should hand back the same slot.
      this.bridge.log(`${this.name}: console went quiet, reconnecting`);
      const { consoleAddress, slot } = this;
      this.reset();
      this.consoleAddress = consoleAddress;
      this.requestedSlot = slot ?? this.requestedSlot;
      this.state = 'connecting';
      this.sendConnect();
      this.changed();
    }
  }

  receive(p) {
    this.lastHeard = Date.now();
    const d = p.data || {};
    const v = this.view;
    switch (p.type) {
      case Type.HANDSHAKE:
        if (this.state === 'connected' && this.slot === d.slot) return;
        this.state = 'connected';
        this.error = null;
        this.slot = d.slot;
        this.serverPort = d.serverPort;
        this.colour = d.colour;
        this.lastMoveTicks = 0;
        this.lastInitial = 0;
        this.bridge.log(`${this.name}: joined slot ${d.slot} (port ${d.serverPort})`);
        this.tick(Date.now());
        break;
      case Type.HEARTBEAT:
        return;
      case Type.DIAGNOSTIC:
        this.send(Type.DIAGNOSTIC, { id: d.id, value: d.value, time: this.clock() });
        return;
      case Type.INITIAL_SETUP:
        this.setupReceived = true;
        v.setup = d;
        break;
      case Type.PLAYER_STATUS:
        v.status = d;
        break;
      case Type.HIDDEN_AGENDA:
        if (!v.agenda || v.agenda.agendaId !== d.agendaId) v.agendaAcked = false;
        v.agenda = d;
        if (v.agendaAcked) this.send(Type.HIDDEN_AGENDA_ACK, { agendaId: d.agendaId });
        break;
      case Type.PREDICTIONS:
        this.offer('predictions', Type.PREDICTION_ACK, d);
        break;
      case Type.ROLES:
        this.offer('roles', Type.ROLE_ACK, d);
        break;
      case Type.TRUST_CARDS:
        this.offer('trust', Type.TRUST_ACK, d);
        break;
      case Type.GENERIC_SYNC:
        v.sync = d.key;
        break;
      case Type.NETWORK_TRANSITION:
        v.transitions++;
        break;
      case Type.PAUSE_RESPONSE:
        v.pause = d.status;
        break;
      case Type.QUIT_RESPONSE:
        break;
      case Type.LOGBOOK_1:
      case Type.LOGBOOK_2:
      case Type.LOGBOOK_3:
        v.logbook[p.type] = d;
        this.send(LOGBOOK_ACK[p.type], { ackId: d.ackId });
        break;
      case Type.REFRESH_LANGUAGE:
        v.language = d.language;
        this.send(Type.LANGUAGE_ACK, { language: d.language });
        break;
      case Type.CLEAR_LOGBOOK:
        v.logbook = {};
        this.send(Type.CLEAR_LOGBOOK_ACK);
        break;
      case Type.GAME_ID:
        v.gameId = d.gameId;
        break;
      case Type.GAME_ENDED:
        v.gameEnded = true;
        break;
      default:
        this.bridge.log(`${this.name}: unhandled ${p.name}`);
        return;
    }
    this.changed();
  }

  // A list of choices. Empty lists are acknowledged straight away, like the app does.
  // The console may resend a list; re-acknowledge it if we already picked.
  offer(kind, ackType, d) {
    const listKey = d.items.map((i) => i.id).join(',') + '|' + (d.syncId ?? '');
    const prev = this.view[kind];
    this.view[kind] = { ...d, listKey };
    if (!prev || prev.listKey !== listKey) this.chosen[kind] = null;
    if (d.items.length === 0) this.send(ackType, { id: NONE });
    else if (this.chosen[kind] !== null) this.send(ackType, { id: this.chosen[kind] });
  }

  choose(kind, id) {
    const ack = { predictions: Type.PREDICTION_ACK, roles: Type.ROLE_ACK, trust: Type.TRUST_ACK }[kind];
    const list = this.view[kind];
    if (!ack || !list || !list.items.some((i) => i.id === id)) return;
    this.chosen[kind] = id;
    this.send(ack, { id });
    this.changed();
  }

  acknowledgeAgenda() {
    if (!this.view.agenda) return;
    this.view.agendaAcked = true;
    this.send(Type.HIDDEN_AGENDA_ACK, { agendaId: this.view.agenda.agendaId });
    this.changed();
  }

  acknowledgeSync() {
    if (this.view.sync === null) return;
    this.send(Type.GENERIC_SYNC, { key: this.view.sync });
    this.view.sync = null;
    this.changed();
  }

  // Seconds since the bridge started, like the app's own clock. It never goes backwards,
  // which matters because the console ignores movement that is not newer than the last.
  clock() {
    return performance.now() / 1000;
  }

  // nx/ny are 0..1 across the touch pad; aspect is its height / width.
  move(touching, nx, ny, aspect) {
    if (this.state !== 'connected') return;
    nx = clamp01(nx);
    ny = clamp01(ny);
    aspect = Number(aspect);
    if (!(aspect >= 0.25 && aspect <= 4)) aspect = SCREEN.height / SCREEN.width;
    // Count in 1/4096 s steps so every packet carries a strictly newer fixed-point time.
    let ticks = Math.floor(this.clock() * 4096);
    if (ticks <= this.lastMoveTicks) ticks = this.lastMoveTicks + 1;
    this.lastMoveTicks = ticks;
    const t = ticks / 4096;
    // The app sends the finger position in DPI-scaled pixels (x2) and as a screen fraction.
    const short = SCREEN.width;
    const w = aspect >= 1 ? short : short / aspect;
    const h = aspect >= 1 ? short * aspect : short;
    const s = SCREEN.dpiScale * 2;
    this.send(Type.MOVEMENT, {
      time: t,
      touching: touching ? 1 : 0,
      x: nx * w * s,
      y: ny * h * s,
      nx,
      ny,
      finger: touching ? 0 : -1,
    });
  }

  takeover() {
    this.send(Type.TAKEOVER_REQUEST);
  }

  pause(paused) {
    this.send(Type.PAUSE_REQUEST, { paused: paused ? 1 : 0 });
  }

  snapshot() {
    return {
      state: this.state,
      error: this.error || null,
      name: this.name,
      slot: this.slot,
      requestedSlot: this.requestedSlot,
      colour: this.colour,
      console: this.consoleAddress,
      ready: this.setupReceived,
      chosen: this.chosen,
      ...this.view,
    };
  }

  changed() {
    this.emit('state', this.snapshot());
  }
}

function clamp01(v) {
  v = Number(v);
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

function bind(port) {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.once('error', reject);
    s.bind(port, () => {
      s.setBroadcast(true);
      s.removeListener('error', reject);
      s.on('error', () => {});
      resolve(s);
    });
  });
}

module.exports = { Bridge, Player, SCREEN };
