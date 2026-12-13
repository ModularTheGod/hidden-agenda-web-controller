'use strict';
// Wire format of the Hidden Agenda companion-app protocol (see docs/protocol.md).
// Every datagram: u32 (type + 1000), u32 total length, then fields. Little-endian.

const PORTS = Object.freeze({
  discovery: 8889, // console broadcasts presence here; ping replies also land here
  client: 8890, // each phone listens here for console packets
  console: 8890, // console listens here for connect + ping
  slotBase: 8891, // console listens on 8891 + slot for each connected phone
});

const PROTOCOL_VERSION = 1012;
const MAX_SLOTS = 6;

const Type = Object.freeze({
  BROADCAST: 0,
  HEARTBEAT: 1,
  CONNECT: 2,
  HANDSHAKE: 3,
  DIAGNOSTIC: 4,
  NETWORK_TRANSITION: 5,
  GENERIC_SYNC: 6,
  SERVER_WAIT_REQUEST: 7,
  SERVER_WAIT_RESPONSE: 8,
  PING: 9,
  MOVEMENT: 1000,
  GESTURE: 1001,
  TAKEOVER_REQUEST: 1002,
  PLAYER_STATUS: 1003,
  HIDDEN_AGENDA: 1004,
  HIDDEN_AGENDA_ACK: 1005,
  PREDICTIONS: 1006,
  PREDICTION_ACK: 1007,
  INITIAL_DATA: 1008,
  INITIAL_SETUP: 1009,
  PAUSE_REQUEST: 1010,
  PAUSE_RESPONSE: 1011,
  QUIT_REQUEST: 1012,
  QUIT_RESPONSE: 1013,
  ROLES: 1014,
  ROLE_ACK: 1015,
  TRUST_CARDS: 1016,
  TRUST_ACK: 1017,
  LOGBOOK_1: 1018,
  LOGBOOK_1_ACK: 1019,
  LOGBOOK_2: 1020,
  LOGBOOK_2_ACK: 1021,
  LOGBOOK_3: 1022,
  LOGBOOK_3_ACK: 1023,
  REFRESH_LANGUAGE: 1024,
  LANGUAGE_ACK: 1025,
  CLEAR_LOGBOOK: 1026,
  CLEAR_LOGBOOK_ACK: 1027,
  GAME_ID: 2000,
  GAME_ENDED: 2001,
});

const TypeName = Object.fromEntries(Object.entries(Type).map(([k, v]) => [v, k]));
const NONE = 0xffffffff; // "nothing chosen" in acknowledgement packets

const color = ['r', 'g', 'b', 'a'];
const list = (name, count, fields) => ({ list: name, count, fields });

const logbook = [
  ['ackId', 'u32'],
  ['category', 'i32'],
  ['count', 'u8'],
  list('entries', 'count', [
    ['id', 'u32'],
    ['isNew', 'u8'],
    ['title', 'str'],
    ['subtitle', 'str'],
    ['picture', 'i32'],
    ['paragraphCount', 'i32'],
    list('paragraphs', 'paragraphCount', [['text', 'str']]),
  ]),
];

// Field order taken from the matching Pack*/Unpack* call sequences in libUE4.so.
// Names marked "guess" in docs/protocol.md are inferred from client getters.
const Schemas = {
  [Type.BROADCAST]: [
    ['version', 'u32'],
    ['serverName', 'str'],
    ['sessionName', 'str'],
    ['slotCount', 'u8'],
    list('slots', 'slotCount', [
      ['colour', 'color'],
      ['available', 'u8'],
      ['playerName', 'str'],
      ['connectionId', 'str'],
    ]),
    ['accepting', 'u8'],
  ],
  [Type.HEARTBEAT]: [],
  [Type.CONNECT]: [
    ['guidA', 'u32'],
    ['guidB', 'u32'],
    ['guidC', 'u32'],
    ['guidD', 'u32'],
    ['playerName', 'str'],
    ['slot', 'u8'],
    ['connectionId', 'str'],
  ],
  [Type.HANDSHAKE]: [
    ['slot', 'i32'],
    ['serverPort', 'u32'],
    ['colour', 'color'],
  ],
  [Type.DIAGNOSTIC]: [
    ['id', 'i32'],
    ['value', 'fixed'],
    ['time', 'fixed'],
  ],
  [Type.NETWORK_TRANSITION]: [],
  [Type.GENERIC_SYNC]: [['key', 'str']],
  [Type.SERVER_WAIT_REQUEST]: [['key', 'str'], ['value', 'i32']],
  [Type.SERVER_WAIT_RESPONSE]: [['key', 'str'], ['value', 'i32']],
  [Type.PING]: [],
  [Type.MOVEMENT]: [
    ['time', 'fixed'],
    ['touching', 'u32'],
    ['x', 'fixed'],
    ['y', 'fixed'],
    ['nx', 'fixed'],
    ['ny', 'fixed'],
    ['finger', 'i32'],
  ],
  [Type.TAKEOVER_REQUEST]: [],
  [Type.PLAYER_STATUS]: [
    ['scoreCount', 'i32'],
    list('scores', 'scoreCount', [['value', 'i32']]),
    ['takeoverCredits', 'u32'],
    ['takeoverProgress', 'fixed'],
    ['showInteractionIcon', 'u8'],
    ['interactionHint', 'str'],
    ['canUseTakeover', 'u8'],
    ['hasTakenOver', 'u8'],
    ['goalStatus', 'u8'],
    ['hiddenAgendaStatus', 'u8'],
    ['pauseStatus', 'u8'],
    ['hintTitle', 'str'],
    ['hintText', 'str'],
    ['hintIcon', 'u8'],
    ['showScore', 'u8'],
    ['showPauseButton', 'u8'],
  ],
  [Type.HIDDEN_AGENDA]: [
    ['agendaId', 'u32'],
    ['hint', 'str'],
    ['hasHiddenAgenda', 'u8'],
    ['value', 'i32'],
    ['icon', 'u8'],
    ['title', 'str'],
  ],
  [Type.HIDDEN_AGENDA_ACK]: [['agendaId', 'u32']],
  [Type.PREDICTIONS]: [
    ['count', 'u32'],
    list('items', 'count', [
      ['id', 'u32'],
      ['title', 'str'],
      ['description', 'str'],
      ['detail', 'str'],
      ['value', 'i32'],
      ['difficulty', 'u8'],
    ]),
    ['lastPredictionUid', 'i32'],
  ],
  [Type.PREDICTION_ACK]: [['id', 'u32']],
  [Type.INITIAL_DATA]: [['playerIcon', 'u32'], ['playerName', 'str']],
  [Type.INITIAL_SETUP]: [
    ['f0', 'u8'],
    ['f1', 'str'],
    ['agendaId', 'u32'],
    ['agendaTitle', 'str'],
    ['f4', 'i32'],
    ['f5', 'str'],
    ['f6', 'str'],
    ['f7', 'str'],
    ['f8', 'i32'],
    ['f9', 'i32'],
    ['f10', 'str'],
    ['f11', 'str'],
    ['hasHiddenAgenda', 'u8'],
    ['takeoverCredits', 'u32'],
    ['hintTitle', 'str'],
    ['hintText', 'str'],
    ['hintIcon', 'u8'],
    ['icon', 'u8'],
    ['language', 'str'],
  ],
  [Type.PAUSE_REQUEST]: [['paused', 'u8']],
  [Type.PAUSE_RESPONSE]: [['status', 'u8']],
  [Type.QUIT_REQUEST]: [['requestId', 'i32']],
  [Type.QUIT_RESPONSE]: [['requestId', 'i32']],
  [Type.ROLES]: [
    ['syncId', 'i32'],
    ['count', 'u32'],
    list('items', 'count', [['id', 'u32'], ['title', 'str'], ['description', 'str']]),
  ],
  [Type.ROLE_ACK]: [['id', 'u32']],
  [Type.TRUST_CARDS]: [
    ['syncId', 'i32'],
    ['count', 'u32'],
    list('items', 'count', [['id', 'u32'], ['name', 'str'], ['colour', 'color']]),
  ],
  [Type.TRUST_ACK]: [['id', 'u32']],
  [Type.LOGBOOK_1]: logbook,
  [Type.LOGBOOK_2]: logbook,
  [Type.LOGBOOK_3]: logbook,
  [Type.LOGBOOK_1_ACK]: [['ackId', 'u32']],
  [Type.LOGBOOK_2_ACK]: [['ackId', 'u32']],
  [Type.LOGBOOK_3_ACK]: [['ackId', 'u32']],
  [Type.REFRESH_LANGUAGE]: [['language', 'str'], ['synopsis', 'str']],
  [Type.LANGUAGE_ACK]: [['language', 'str']],
  [Type.CLEAR_LOGBOOK]: [],
  [Type.CLEAR_LOGBOOK_ACK]: [],
  [Type.GAME_ID]: [['gameId', 'str']],
  [Type.GAME_ENDED]: [],
};

class Writer {
  constructor() {
    this.parts = [];
  }
  raw(buf) {
    this.parts.push(buf);
  }
  u32(v) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0);
    this.raw(b);
  }
  i32(v) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v | 0);
    this.raw(b);
  }
  u8(v) {
    this.raw(Buffer.from([v & 0xff]));
  }
  fixed(v) {
    // FixedPoint: float * 4096, truncated (fcvtzs #12)
    this.i32(clampI32(Math.trunc(v * 4096)));
  }
  color(c) {
    // LinearColor: 4 x int32, float * 1024 (fcvtzs #10)
    for (const k of color) this.i32(clampI32(Math.trunc((c?.[k] ?? 0) * 1024)));
  }
  str(s) {
    const b = Buffer.from(String(s ?? ''), 'utf8');
    this.u32(b.length);
    this.raw(b);
  }
  buffer() {
    return Buffer.concat(this.parts);
  }
}

class Reader {
  constructor(buf, pos = 0) {
    this.buf = buf;
    this.pos = pos;
  }
  need(n) {
    if (this.pos + n > this.buf.length) throw new RangeError(`packet too short at ${this.pos}`);
  }
  u32() {
    this.need(4);
    const v = this.buf.readUInt32LE(this.pos);
    this.pos += 4;
    return v;
  }
  i32() {
    this.need(4);
    const v = this.buf.readInt32LE(this.pos);
    this.pos += 4;
    return v;
  }
  u8() {
    this.need(1);
    return this.buf[this.pos++];
  }
  fixed() {
    return this.i32() / 4096;
  }
  color() {
    const c = {};
    for (const k of color) c[k] = this.i32() / 1024;
    return c;
  }
  str() {
    const n = this.u32();
    this.need(n);
    const s = this.buf.toString('utf8', this.pos, this.pos + n);
    this.pos += n;
    return s;
  }
}

function clampI32(v) {
  return Math.max(-0x80000000, Math.min(0x7fffffff, v));
}

function writeFields(w, schema, data) {
  for (const f of schema) {
    if (f.list) {
      const items = data[f.list] || [];
      for (const item of items) writeFields(w, f.fields, item);
    } else {
      const [name, type] = f;
      let v = data[name];
      if (v === undefined) v = countFor(schema, name, data);
      w[type](v ?? (type === 'str' ? '' : type === 'color' ? null : 0));
    }
  }
}

// Count fields are filled from the list they describe when the caller leaves them out.
function countFor(schema, name, data) {
  const l = schema.find((f) => f.list && f.count === name);
  return l ? (data[l.list] || []).length : undefined;
}

function readFields(r, schema) {
  const out = {};
  for (const f of schema) {
    if (f.list) {
      const n = out[f.count];
      if (!(n >= 0) || n > 10000) throw new RangeError(`bad count ${n} for ${f.list}`);
      out[f.list] = [];
      for (let i = 0; i < n; i++) out[f.list].push(readFields(r, f.fields));
    } else {
      out[f[0]] = r[f[1]]();
    }
  }
  return out;
}

function encode(type, data = {}) {
  const schema = Schemas[type];
  if (!schema) throw new Error(`no schema for packet type ${type}`);
  const w = new Writer();
  writeFields(w, schema, data);
  const body = w.buffer();
  const head = Buffer.alloc(8);
  head.writeUInt32LE(type + 1000, 0);
  head.writeUInt32LE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

// Mirrors FInboundPacket::Validate: size > 7 and the length field matches the datagram.
function decode(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
  const type = buf.readUInt32LE(0) - 1000;
  if (buf.readUInt32LE(4) !== buf.length) return null;
  const schema = Schemas[type];
  const packet = { type, name: TypeName[type] || `UNKNOWN_${type}` };
  if (!schema) {
    packet.raw = buf.subarray(8);
    return packet;
  }
  try {
    packet.data = readFields(new Reader(buf, 8), schema);
  } catch (err) {
    packet.error = err.message;
    packet.raw = buf.subarray(8);
  }
  return packet;
}

module.exports = { PORTS, PROTOCOL_VERSION, MAX_SLOTS, NONE, Type, TypeName, Schemas, Writer, Reader, encode, decode };
