'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Bridge } = require('../src/bridge');
const { FakeConsole } = require('../src/fake-console');
const { createServer } = require('../src/server');
const { Type } = require('../src/protocol');

function client(url) {
  const ws = new WebSocket(url);
  const inbox = [];
  ws.onmessage = (e) => inbox.push(JSON.parse(e.data));
  const opened = new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  const wait = async (pred, ms = 3000) => {
    const end = Date.now() + ms;
    for (;;) {
      const m = [...inbox].reverse().find(pred);
      if (m) return m;
      if (Date.now() > end) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return { ws, inbox, opened, wait, send: (o) => ws.send(JSON.stringify(o)) };
}

// The client side of this test uses Node's built-in WebSocket: Node 22+, or Node 20 with
// --experimental-websocket. The bridge itself does not need it.
const noWebSocket =
  typeof WebSocket === 'undefined' && 'needs a built-in WebSocket client (Node 22+, or Node 20 with --experimental-websocket)';

test('phone page joins through the WebSocket and sees its own state', { skip: noWebSocket }, async (t) => {
  const base = 29960;
  const ports = { discovery: base, client: base + 1, console: base + 2 };
  const bridge = new Bridge({ consoleHost: '127.0.0.1', ports });
  await bridge.start();
  const fake = new FakeConsole({
    consolePort: ports.console,
    slotBase: base + 3,
    clientPort: ports.client,
    discovery: { address: '127.0.0.1', port: ports.discovery },
    broadcastMs: 200,
  });
  await fake.start();
  const server = createServer(bridge, { graceMs: 100 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  t.after(async () => {
    server.close();
    await bridge.stop();
    await fake.stop();
  });

  const page = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Hidden Agenda/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/../package.json`)).status, 404);

  const c = client(`ws://127.0.0.1:${port}/ws`);
  await c.opened;
  await c.wait((m) => m.t === 'consoles' && m.consoles.length === 1);
  c.send({ t: 'hello', id: 'phone-123456' });
  await c.wait((m) => m.t === 'state' && m.state.state === 'idle');
  c.send({ t: 'join', name: 'Gf', slot: 4 });
  const s = await c.wait((m) => m.t === 'state' && m.state.ready);
  assert.equal(s.state.slot, 4);
  assert.equal(fake.slots[4].name, 'Gf');

  c.send({ t: 'move', touching: true, x: 0.1, y: 0.9, aspect: 2 });
  c.send({ t: 'takeover' });
  await c.wait(() => fake.slots[4].moves.length && fake.slots[4].received.some((p) => p.type === Type.TAKEOVER_REQUEST));

  // A long message forces the 16-bit length path in both directions.
  fake.send(4, Type.GAME_ID, { gameId: 'g'.repeat(300) });
  const big = await c.wait((m) => m.t === 'state' && m.state.gameId);
  assert.equal(big.state.gameId.length, 300);

  // Closing the last tab gives the seat back after the grace period.
  c.ws.close();
  await new Promise((r) => fake.once('drop', r));
  assert.equal(bridge.players.size, 0);
});
