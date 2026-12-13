'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Type, encode, decode, PROTOCOL_VERSION } = require('../src/protocol');

test('header is type + 1000 then total length, little-endian', () => {
  const b = encode(Type.PING);
  assert.deepEqual([...b], [0xf1, 0x03, 0, 0, 8, 0, 0, 0]); // 1009, 8
  const g = encode(Type.GAME_ID, { gameId: 'ab' });
  assert.equal(g.readUInt32LE(0), 3000);
  assert.equal(g.readUInt32LE(4), 14);
  assert.deepEqual([...g.subarray(8)], [2, 0, 0, 0, 0x61, 0x62]);
});

test('connect packet matches ConnectToServer field order', () => {
  const b = encode(Type.CONNECT, { guidA: 1, guidB: 2, guidC: 3, guidD: 4, playerName: 'Jo', slot: 5, connectionId: 'X' });
  const expect = Buffer.concat([
    Buffer.from([0xea, 0x03, 0, 0, 36, 0, 0, 0]),
    Buffer.from([1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0]),
    Buffer.from([2, 0, 0, 0, 0x4a, 0x6f]),
    Buffer.from([5]),
    Buffer.from([1, 0, 0, 0, 0x58]),
  ]);
  assert.deepEqual(b, expect);
});

test('fixed point is x4096 and colours are x1024', () => {
  const b = encode(Type.HANDSHAKE, { slot: 2, serverPort: 8893, colour: { r: 1, g: 0.5, b: 0, a: 1 } });
  assert.equal(b.readInt32LE(16), 1024);
  assert.equal(b.readInt32LE(20), 512);
  const m = decode(encode(Type.MOVEMENT, { time: 1.5, touching: 1, x: -3.25, y: 0, nx: 0.5, ny: 1, finger: -1 }));
  assert.equal(m.data.time, 1.5);
  assert.equal(m.data.x, -3.25);
  assert.equal(m.data.finger, -1);
  assert.equal(encode(Type.MOVEMENT, { time: 1.5 }).readInt32LE(8), 6144);
});

test('presence packet round-trips with its slot list', () => {
  const slots = Array.from({ length: 6 }, (_, i) => ({
    colour: { r: i / 8, g: 0, b: 1, a: 1 },
    available: i % 2,
    playerName: i ? '' : 'Owen',
    connectionId: i ? '' : 'ABC',
  }));
  const p = decode(encode(Type.BROADCAST, { version: PROTOCOL_VERSION, serverName: 'PS5', sessionName: '', slots, accepting: 1 }));
  assert.equal(p.name, 'BROADCAST');
  assert.equal(p.data.slotCount, 6);
  assert.equal(p.data.slots[0].playerName, 'Owen');
  assert.equal(p.data.slots[3].available, 1);
  assert.equal(p.data.accepting, 1);
});

test('nested logbook lists round-trip', () => {
  const entries = [{ id: 9, isNew: 1, title: 'T', subtitle: 'S', picture: 3, paragraphs: [{ text: 'a' }, { text: 'é' }] }];
  const p = decode(encode(Type.LOGBOOK_2, { ackId: 4, category: 1, entries }));
  assert.equal(p.data.count, 1);
  assert.equal(p.data.entries[0].paragraphCount, 2);
  assert.equal(p.data.entries[0].paragraphs[1].text, 'é');
});

test('decode rejects bad lengths and keeps unknown types raw', () => {
  const b = encode(Type.GAME_ID, { gameId: 'x' });
  assert.equal(decode(b.subarray(0, b.length - 1)), null);
  assert.equal(decode(Buffer.alloc(4)), null);
  const u = Buffer.from([0x10, 0x27, 0, 0, 9, 0, 0, 0, 7]); // type 9000
  const p = decode(u);
  assert.equal(p.type, 9000);
  assert.deepEqual([...p.raw], [7]);
  const short = Buffer.from([0xb8, 0x0b, 0, 0, 10, 0, 0, 0, 5, 0]); // GAME_ID claiming a 5 byte string
  assert.match(decode(short).error, /too short/);
});
