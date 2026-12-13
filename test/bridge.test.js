'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { Bridge } = require('../src/bridge');
const { FakeConsole } = require('../src/fake-console');
const { Type, NONE } = require('../src/protocol');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await sleep(20);
  }
}

async function setup(t, base) {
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
  t.after(async () => {
    await bridge.stop();
    await fake.stop();
  });
  await until(() => bridge.consoles.size === 1);
  return { bridge, fake };
}

test('two players join, get set up and route by source port', async (t) => {
  const { bridge, fake } = await setup(t, 29880);
  const [c] = bridge.consoleList();
  assert.equal(c.serverName, 'Fake PS5');
  assert.equal(c.slots.length, 6);

  const a = bridge.player('alice-0001');
  const b = bridge.player('bob-000002');
  a.join({ name: 'Alice', slot: 0 });
  b.join({ name: 'Bob', slot: 3 });
  await until(() => a.setupReceived && b.setupReceived);
  assert.equal(a.slot, 0);
  assert.equal(b.slot, 3);
  assert.equal(fake.slots[0].name, 'Alice');
  assert.equal(fake.slots[3].name, 'Bob');

  fake.send(3, Type.HIDDEN_AGENDA, { agendaId: 5, hint: 'h', hasHiddenAgenda: 1, value: 2, title: 'Secret' });
  await until(() => b.view.agenda);
  assert.equal(b.view.agenda.title, 'Secret');
  assert.equal(a.view.agenda, null);

  b.acknowledgeAgenda();
  const ack = await until(() => fake.slots[3].received.find((p) => p.type === Type.HIDDEN_AGENDA_ACK));
  assert.equal(ack.data.agendaId, 5);

  a.move(true, 0.5, 0.25, 16 / 9);
  a.move(true, 0.6, 0.25, 16 / 9);
  await until(() => fake.slots[0].moves.length >= 2);
  const [m1, m2] = fake.slots[0].moves;
  assert.equal(m1.touching, 1);
  assert.equal(m1.finger, 0);
  assert.ok(m2.time > m1.time);
  assert.ok(Math.abs(m1.nx - 0.5) < 1e-3);
  assert.ok(Math.abs(m1.x - 0.5 * 1080 * 2) < 1);
  assert.equal(fake.slots[3].moves.length, 0);
});

test('choices: empty lists are acked with NONE, picks are acked with the id', async (t) => {
  const { bridge, fake } = await setup(t, 29900);
  const p = bridge.player('chooser-01');
  p.join({ name: 'C', slot: 1 });
  await until(() => p.setupReceived);

  fake.send(1, Type.ROLES, { syncId: 1, items: [] });
  const none = await until(() => fake.slots[1].received.find((x) => x.type === Type.ROLE_ACK));
  assert.equal(none.data.id, NONE);

  fake.send(1, Type.TRUST_CARDS, { syncId: 2, items: [{ id: 11, name: 'Becky' }, { id: 12, name: 'Finn' }] });
  await until(() => p.view.trust);
  p.choose('trust', 99); // not offered, ignored
  p.choose('trust', 12);
  const pick = await until(() => fake.slots[1].received.find((x) => x.type === Type.TRUST_ACK));
  assert.equal(pick.data.id, 12);
  assert.equal(fake.slots[1].received.filter((x) => x.type === Type.TRUST_ACK).length, 1);

  fake.send(1, Type.LOGBOOK_3, { ackId: 77, category: 0, entries: [] });
  const lb = await until(() => fake.slots[1].received.find((x) => x.type === Type.LOGBOOK_3_ACK));
  assert.equal(lb.data.ackId, 77);
});

test('leaving sends a quit and frees the seat', async (t) => {
  const { bridge, fake } = await setup(t, 29920);
  const p = bridge.player('leaver-001');
  p.join({ name: 'L', slot: 2 });
  await until(() => p.setupReceived);
  const dropped = once(fake, 'drop');
  bridge.removePlayer('leaver-001');
  await dropped;
  assert.equal(fake.slots[2].connected, false);
  await until(() => bridge.consoleList()[0].slots[2].available);
});

test('a taken seat is refused by the console', async (t) => {
  const { bridge, fake } = await setup(t, 29940);
  const a = bridge.player('first-0001');
  a.join({ name: 'A', slot: 0 });
  await until(() => a.setupReceived);
  const b = bridge.player('second-001');
  const rejected = once(fake, 'rejected');
  b.join({ name: 'B', slot: 0 });
  await rejected;
  assert.equal(b.state, 'connecting');
});
