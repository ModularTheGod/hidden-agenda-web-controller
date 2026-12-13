'use strict';
// Drives a FakeConsole with sample content so the phone UI can be tried without a PlayStation.

const { Type } = require('./protocol');

const STEPS = [
  (c, i) =>
    c.send(i, Type.PLAYER_STATUS, {
      scores: [{ value: 0 }],
      takeoverCredits: 1,
      takeoverProgress: 0.25,
      canUseTakeover: 1,
      hintTitle: 'Demo mode',
      hintText: 'This is the fake console. Drag on the pad, try the buttons.',
      showScore: 1,
      showPauseButton: 1,
    }),
  (c, i) =>
    c.send(i, Type.HIDDEN_AGENDA, {
      agendaId: 7,
      hint: 'Make sure the officer does not trust the suspect.',
      hasHiddenAgenda: 1,
      value: 10,
      icon: 0,
      title: 'Sow doubt',
    }),
  (c, i) =>
    c.send(i, Type.PREDICTIONS, {
      items: [
        { id: 1, title: 'Felicity survives', description: 'Predict she makes it out alive.', value: 5, difficulty: 1 },
        { id: 2, title: 'Finn is arrested', description: 'Predict Finn ends up in cuffs.', value: 5, difficulty: 2 },
      ],
      lastPredictionUid: 0,
    }),
  (c, i) =>
    c.send(i, Type.TRUST_CARDS, {
      syncId: 1,
      items: [
        { id: 1, name: 'Becky', colour: { r: 0.2, g: 0.5, b: 1, a: 1 } },
        { id: 2, name: 'Felicity', colour: { r: 1, g: 0.3, b: 0.3, a: 1 } },
      ],
    }),
  (c, i) => c.send(i, Type.GENERIC_SYNC, { key: 'demo_continue' }),
  (c, i) =>
    c.send(i, Type.LOGBOOK_1, {
      ackId: 1,
      category: 0,
      entries: [{ id: 1, isNew: 1, title: 'The Trapper', subtitle: 'Case file', picture: 0, paragraphs: [{ text: 'A serial killer has been caught. Or has he?' }] }],
    }),
];

function runDemo(fake, log = () => {}) {
  fake.on('ready', (slot) => {
    log(`demo: ${slot.name} is ready in seat ${slot.index + 1}`);
    STEPS.forEach((step, n) => setTimeout(() => slot.connected && step(fake, slot.index), 800 * (n + 1)));
  });
  fake.on('packet', (slot, p) => {
    if (p.type === Type.HEARTBEAT || p.type === Type.MOVEMENT || p.type === Type.INITIAL_DATA) return;
    log(`demo: ${slot.name} sent ${p.name} ${p.data ? JSON.stringify(p.data) : ''}`);
    if (p.type === Type.TAKEOVER_REQUEST) {
      fake.send(slot.index, Type.PLAYER_STATUS, { scores: [{ value: 0 }], takeoverCredits: 0, hasTakenOver: 1, showScore: 1, showPauseButton: 1, hintTitle: 'Takeover!', hintText: 'You are in control.' });
    }
  });
}

module.exports = { runDemo };
