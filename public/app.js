'use strict';

const $ = (id) => document.getElementById(id);
const store = window.localStorage;

function playerId() {
  let id = store.getItem('ha-id');
  if (!id) {
    id = Array.from({ length: 24 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
    store.setItem('ha-id', id);
  }
  return id;
}

let sock = null;
let consoles = [];
let state = null;
let picked = { console: null, slot: null };
let agendaShown = false;
let paused = false;

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  sock = new WebSocket(`${proto}://${location.host}/ws`);
  sock.onopen = () => {
    $('link').textContent = 'online';
    send({ t: 'hello', id: playerId() });
  };
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'consoles') {
      consoles = m.consoles;
      renderJoin();
    } else if (m.t === 'state') {
      state = m.state;
      render();
    } else if (m.t === 'error') {
      showJoinError(m.message);
    }
  };
  sock.onclose = () => {
    $('link').textContent = 'reconnecting…';
    $('dot').classList.remove('on');
    setTimeout(connect, 1500);
  };
}

function send(o) {
  if (sock && sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(o));
}

function css(c) {
  if (!c) return 'var(--muted)';
  const v = (x) => Math.round(Math.max(0, Math.min(1, x)) ** (1 / 2.2) * 255);
  return `rgb(${v(c.r)}, ${v(c.g)}, ${v(c.b)})`;
}

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e[k] = v;
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
}

function showJoinError(msg) {
  $('joinError').textContent = msg || '';
  $('joinError').hidden = !msg;
}

// ---------- join screen ----------

function renderJoin() {
  const box = $('consoles');
  box.replaceChildren();
  if (!consoles.length) {
    box.append(el('p', { class: 'muted' }, 'Looking for the PlayStation on your network…'));
    $('joinBtn').disabled = true;
    return;
  }
  if (!consoles.some((c) => c.address === picked.console)) picked.console = consoles[0].address;
  for (const c of consoles) {
    const slots = el('div', { class: 'slots' });
    c.slots.forEach((s) => {
      const free = s.available || s.mine;
      const b = el(
        'button',
        {
          class: 'slot' + (picked.console === c.address && picked.slot === s.slot ? ' picked' : ''),
          disabled: !free,
          onclick: () => {
            picked = { console: c.address, slot: s.slot };
            renderJoin();
          },
        },
        el('i', { style: `background:${css(s.colour)}` }),
        free ? `Seat ${s.slot + 1}` : s.playerName || 'Taken',
      );
      slots.append(b);
    });
    box.append(
      el('div', { class: 'console' }, el('strong', {}, c.serverName || 'PlayStation'), el('span', { class: 'muted small' }, c.address), slots),
    );
  }
  const c = consoles.find((x) => x.address === picked.console);
  const s = c && c.slots.find((x) => x.slot === picked.slot);
  if (!s || !(s.available || s.mine)) {
    const first = c && c.slots.find((x) => x.available);
    picked.slot = first ? first.slot : null;
    if (first) return renderJoin();
  }
  $('joinBtn').disabled = picked.slot === null || !$('name').value.trim();
}

$('name').value = store.getItem('ha-name') || '';
$('name').addEventListener('input', renderJoin);
$('joinBtn').addEventListener('click', () => {
  const name = $('name').value.trim();
  store.setItem('ha-name', name);
  showJoinError('');
  send({ t: 'join', name, slot: picked.slot, console: picked.console });
});

// ---------- play screen ----------

function render() {
  const s = state;
  const inGame = s.state === 'connecting' || s.state === 'connected';
  $('join').hidden = inGame;
  $('play').hidden = !inGame;
  $('dot').classList.toggle('on', s.state === 'connected');
  $('who').textContent = inGame ? s.name : 'Hidden Agenda';
  $('link').textContent = { connecting: 'joining…', connected: `seat ${s.slot + 1}`, failed: 'not joined', idle: 'online' }[s.state];
  if (s.colour) document.documentElement.style.setProperty('--me', css(s.colour));
  if (s.state === 'failed') showJoinError(s.error);
  if (!inGame) return renderJoin();

  const st = s.status || {};
  const scores = (st.scores || []).map((x) => x.value);
  $('score').hidden = !st.showScore || !scores.length;
  $('score').textContent = `Score ${scores.join(' / ')}`;
  const credits = st.takeoverCredits ?? s.setup?.takeoverCredits ?? 0;
  $('credits').textContent = credits;
  $('progress').style.width = `${Math.round(Math.max(0, Math.min(1, st.takeoverProgress || 0)) * 100)}%`;
  $('takeoverBtn').disabled = !(st.canUseTakeover && credits > 0);

  const title = st.hintTitle || '';
  const text = st.hintText || st.interactionHint || '';
  $('hint').hidden = !title && !text;
  $('hintTitle').textContent = title;
  $('hintText').textContent = text;

  $('sync').hidden = s.sync === null || s.sync === undefined;

  const a = s.agenda;
  const hasAgenda = !!(a && (a.hasHiddenAgenda || a.title));
  $('agenda').hidden = !hasAgenda;
  if (hasAgenda) {
    $('agendaTitle').textContent = a.title;
    $('agendaHint').textContent = a.hint;
    $('agendaValue').textContent = a.value ? `Worth ${a.value} points` : '';
    $('agendaAck').hidden = s.agendaAcked;
    if (!s.agendaAcked) agendaShown = true;
  }
  $('agendaBody').hidden = !agendaShown;
  $('agendaToggle').textContent = agendaShown ? 'Hide' : 'Show';

  renderChoices(s);

  $('ended').hidden = !s.gameEnded;
  $('pauseBtn').hidden = !st.showPauseButton;
  renderLogbook(s.logbook || {});
}

const CHOICE_TEXT = {
  predictions: ['Make a prediction', (i) => [i.title, i.description || i.detail]],
  roles: ['Choose a role', (i) => [i.title, i.description]],
  trust: ['Who do you trust?', (i) => [i.name, null]],
};

function renderChoices(s) {
  const box = $('choices');
  box.replaceChildren();
  for (const [kind, [heading, label]] of Object.entries(CHOICE_TEXT)) {
    const list = s[kind];
    if (!list || !list.items || !list.items.length) continue;
    const chosen = s.chosen?.[kind];
    const card = el('div', { class: 'card attention' }, el('h2', {}, heading));
    for (const item of list.items) {
      const [main, sub] = label(item);
      card.append(
        el(
          'button',
          {
            class: 'choice' + (chosen === item.id ? ' picked' : ''),
            style: item.colour ? `border-left: 6px solid ${css(item.colour)}` : '',
            onclick: () => send({ t: 'choose', kind, id: item.id }),
          },
          main || `Option ${item.id}`,
          sub ? el('small', {}, sub) : null,
        ),
      );
    }
    box.append(card);
  }
}

function renderLogbook(book) {
  const box = $('logbook');
  const entries = Object.values(book).flatMap((b) => b.entries || []);
  if (!entries.length) {
    box.textContent = 'Nothing yet.';
    return;
  }
  box.replaceChildren(
    ...entries.map((e) =>
      el(
        'div',
        { class: 'entry' },
        el('strong', {}, e.title),
        e.subtitle ? el('div', {}, e.subtitle) : null,
        ...(e.paragraphs || []).map((p) => el('p', {}, p.text)),
      ),
    ),
  );
}

$('takeoverBtn').addEventListener('click', () => send({ t: 'takeover' }));
$('syncBtn').addEventListener('click', () => send({ t: 'syncAck' }));
$('agendaAck').addEventListener('click', () => {
  agendaShown = false;
  send({ t: 'agendaAck' });
});
$('agendaToggle').addEventListener('click', () => {
  agendaShown = !agendaShown;
  render();
});
$('pauseBtn').addEventListener('click', () => {
  paused = !paused;
  $('pauseBtn').textContent = paused ? 'Resume' : 'Pause';
  send({ t: 'pause', paused });
});
$('leaveBtn').addEventListener('click', () => {
  if (confirm('Leave the game?')) send({ t: 'leave' });
});

// ---------- touch pad ----------
// Sends the finger position about 30 times a second while touching, like the app's tick.

const pad = $('pad');
let finger = null; // { id, x, y }
let timer = null;

function padPoint(e) {
  const r = pad.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, aspect: r.height / r.width };
}

function sendMove(touching) {
  if (!finger) return;
  send({ t: 'move', touching, x: finger.x, y: finger.y, aspect: finger.aspect });
}

function drawCursor() {
  if (!finger) return;
  $('cursor').style.left = `${finger.x * 100}%`;
  $('cursor').style.top = `${finger.y * 100}%`;
}

pad.addEventListener('pointerdown', (e) => {
  if (finger) return;
  e.preventDefault();
  pad.setPointerCapture(e.pointerId);
  finger = { id: e.pointerId, ...padPoint(e) };
  pad.classList.add('touching');
  drawCursor();
  sendMove(true);
  clearInterval(timer);
  timer = setInterval(() => sendMove(true), 33);
});

pad.addEventListener('pointermove', (e) => {
  if (!finger || e.pointerId !== finger.id) return;
  e.preventDefault();
  Object.assign(finger, padPoint(e));
  drawCursor();
});

function release(e) {
  if (!finger || e.pointerId !== finger.id) return;
  clearInterval(timer);
  // A few release packets in case one is lost on the Wi-Fi.
  sendMove(false);
  const last = finger;
  let n = 0;
  timer = setInterval(() => {
    send({ t: 'move', touching: false, x: last.x, y: last.y, aspect: last.aspect });
    if (++n >= 3) clearInterval(timer);
  }, 33);
  finger = null;
  pad.classList.remove('touching');
}
pad.addEventListener('pointerup', release);
pad.addEventListener('pointercancel', release);

document.addEventListener('gesturestart', (e) => e.preventDefault());

renderJoin();
connect();
