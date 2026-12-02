import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { compactCopy, cqFor, makeCallsign, readCopy } from '../public/assets/js/callsign.js';

test('callsigns are prefix, area digit and a three letter suffix', () => {
  for (let i = 0; i < 500; i++) {
    const call = makeCallsign();
    assert.match(call, /^[A-Z0-9]{1,2}[0-9][A-PR-Z][A-Z]{2}$/);
    assert.notEqual(readCopy(call, 'XX0XX'), 'agn');
  }
});

test('AGN is a command only on its own', () => {
  assert.equal(readCopy('AGN', 'DL3ABC'), 'agn');
  assert.equal(readCopy('AGN ', 'DL3ABC'), 'agn');
  assert.equal(readCopy('DL1AGN', 'DL1AGN'), 'correct');
  assert.equal(readCopy('DL1 AGN', 'DL1AGN'), 'correct');
  assert.equal(readCopy('DL1AGN', 'DL3ABC'), null);
  assert.equal(readCopy('DL1 AGN', 'DL3ABC'), null);
});

test('pauses inside the callsign are ignored', () => {
  assert.equal(readCopy('DL3', 'DL3ABC'), null);
  assert.equal(readCopy('DL3 AB C', 'DL3ABC'), 'correct');
  assert.equal(compactCopy('DL3 AB C'), 'DL3ABC');
  assert.equal(cqFor('DL3ABC'), 'CQ CQ DE DL3ABC');
});

/* ---------- the real trainer and keyer, driven by a straight key on a fake clock ---------- */

function fakeElement() {
  const classes = new Set();
  const listeners = {};
  const el = {
    value: '', textContent: '', hidden: false, disabled: false, checked: false, dataset: {},
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      toggle: (c, on = !classes.has(c)) => (on ? classes.add(c) : classes.delete(c), on),
      contains: c => classes.has(c),
    },
    addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
    dispatchEvent: e => (listeners[e.type] ?? []).forEach(fn => fn(e)),
    append(...parts) { this.textContent += parts.map(p => (typeof p === 'string' ? p : p.textContent)).join(''); },
    setAttribute() {}, focus() {}, matches: () => false,
    closest: () => el.parent ??= fakeElement(),
    querySelector: () => fakeElement(),
  };
  return el;
}
const elements = new Map();
const byId = id => {
  if (!elements.has(id)) elements.set(id, fakeElement());
  return elements.get(id);
};
const windowListeners = {};
globalThis.window = { addEventListener: (type, fn) => (windowListeners[type] ??= []).push(fn) };
globalThis.innerWidth = 1000;
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.document = {
  hidden: false,
  body: fakeElement(),
  getElementById: byId,
  querySelector: () => fakeElement(),
  querySelectorAll: () => [],
  createElement: () => fakeElement(),
  addEventListener() {},
  dispatchEvent() {},
};
const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
const audioNode = extra => ({ connect: next => next, disconnect() {}, ...extra });
globalThis.AudioContext = class {
  currentTime = 0;
  state = 'running';
  destination = audioNode();
  createOscillator() { return audioNode({ frequency: param(), start() {}, stop() {} }); }
  createGain() { return audioNode({ gain: param() }); }
  createDynamicsCompressor() { return audioNode({ threshold: param(), knee: param(), ratio: param() }); }
};
globalThis.fetch = async () => ({ ok: true, json: async () => ({}) });

byId('speed').value = '20';      // TX: 60 ms unit
byId('trainSpeed').value = '25';
byId('trainEff').value = '15';
byId('vol').value = '50';
byId('pitch').value = '600';
byId('latency').value = '0';
byId('mode').value = 'Straight key';

mock.timers.enable({ apis: ['setTimeout', 'Date'] });
const t0 = Date.now();
Object.defineProperty(performance, 'now', { value: () => Date.now() - t0, configurable: true });

const { PATTERNS, ALPHABET, farnsworthTimeline } = await import('../public/assets/js/morse.js');
const keyer = await import('../public/assets/js/keyer.js');
const training = await import('../public/assets/js/training.js');
keyer.initKeyer();
training.initTraining();
training.enterTraining();

const TX_UNIT = 60;
const tick = ms => mock.timers.tick(ms);
const press = (type, code) => (windowListeners[type] ?? []).forEach(fn => fn({ type, code, target: byId('pad'), repeat: false, preventDefault() {} }));

/** Keys `text` on the straight key; a space in the text is a word gap. Ends on the last key-up. */
function send(text) {
  [...text].forEach((char, i) => {
    if (char === ' ') return tick(7 * TX_UNIT);
    if (i && text[i - 1] !== ' ') tick(3 * TX_UNIT);
    [...PATTERNS[ALPHABET.indexOf(char)]].forEach((el, e) => {
      if (e) tick(TX_UNIT);
      press('keydown', 'KeyZ');
      tick((el === '.' ? 1 : 3) * TX_UNIT);
      press('keyup', 'KeyZ');
    });
  });
}
const pause = ms => tick(ms);
const finishWord = () => tick(8 * TX_UNIT);     // past the keyer's word gap
const waitForPlayback = () => tick(60000);
const lcd = () => byId('trainChar').textContent;
const status = () => byId('trainStatus').textContent;
const copied = () => byId('trainCopy').textContent;

/** Math.random answers that make makeCallsign() return the same call as `values`. */
function withCall(values, fn) {
  const queue = [...values];
  const original = Math.random;
  Math.random = () => queue.shift() ?? 0;
  try { return fn(); } finally { Math.random = original; }
}
const callFrom = values => { let i = 0; return makeCallsign(() => values[i++]); };

const DL3ABC = [11.5 / 51, .35, .5 / 26, 1.5 / 26, 2.5 / 26];
const DL1AGN = [11.5 / 51, .15, .5 / 26, 6.5 / 26, 13.5 / 26];

function startRound(values) {
  withCall(values, () => {
    byId('trainMode').value = 'Callsign Copy';
    byId('trainMode').onchange();
  });
  return callFrom(values);
}

test('the generator stubs give the intended calls', () => {
  assert.equal(callFrom(DL3ABC), 'DL3ABC');
  assert.equal(callFrom(DL1AGN), 'DL1AGN');
});

test('repeated AGN replays only the call, never counts as an error, then a correct copy confirms itself', () => {
  const call = startRound(DL3ABC);
  assert.equal(lcd(), 'Receiving…');
  assert.doesNotMatch(lcd() + status() + copied(), /DL3ABC/);
  waitForPlayback();
  assert.equal(lcd(), 'Copy with your paddles');

  for (let n = 1; n <= 3; n++) {
    send('AGN');
    finishWord();
    tick(1);
    assert.equal(lcd(), 'Receiving…', `AGN ${n} starts a repeat`);
    assert.equal(keyer.getDecodedText(), '', 'the command is cleared');
    assert.match(byId('trainPos').textContent, new RegExp(`${n} AGN`));
    send('E');                     // keying during the repeat is ignored
    tick(farnsworthTimeline(call, 25, 15).total + 200);
    assert.equal(lcd(), 'Copy with your paddles', 'the repeat is the call alone, not the whole CQ');
    assert.equal(keyer.getDecodedText(), '');
  }

  send(call);
  tick(TX_UNIT * 3);
  assert.equal(lcd(), 'Copy with your paddles', 'no grading before the word boundary');
  finishWord();
  tick(1);
  assert.equal(lcd(), 'Correct ✓');
  assert.match(copied(), /Sent: {3}DL3ABC\nCopied: DL3ABC\nAGN: {4}3$/);
});

test('a callsign ending in AGN is graded, not repeated', () => {
  const call = startRound(DL1AGN);
  waitForPlayback();
  send(call);
  finishWord();
  tick(1);
  assert.equal(lcd(), 'Correct ✓');
});

test('a long pause mid-callsign keeps listening, even before AGN', () => {
  startRound(DL1AGN);
  waitForPlayback();
  send('DL1');
  pause(5000);
  assert.equal(keyer.getDecodedText(), 'DL1 ');
  assert.equal(lcd(), 'Copy with your paddles');
  send('AGN');
  finishWord();
  tick(1);
  assert.equal(lcd(), 'Correct ✓', 'DL1 + pause + AGN is the call, not a repeat request');
});

test('Check copy grades an unfinished attempt and highlights differences', () => {
  startRound(DL3ABC);
  waitForPlayback();
  send('DL3AX');
  byId('trainCheck').onclick();
  assert.equal(lcd(), 'Not quite');
  assert.match(copied(), /Sent: {3}DL3ABC\nCopied: DL3AX_\nAGN: {4}0$/);
  send('E');
  assert.equal(keyer.getDecodedText(), 'DL3AX', 'input is closed after grading');
});

test('Next during playback starts a fresh round and drops the old one', () => {
  startRound(DL3ABC);
  tick(500);
  assert.equal(byId('trainNext').disabled, false);
  withCall(DL1AGN, () => byId('trainNext').onclick());
  waitForPlayback();
  assert.equal(lcd(), 'Copy with your paddles');
  send('DL3ABC');
  finishWord();
  tick(1);
  assert.equal(lcd(), 'Copy with your paddles', 'the old call no longer matches');
  byId('trainCheck').onclick();
  assert.match(copied(), /Sent: {3}DL1AGN/);
});

test('Next during an AGN repeat starts a fresh round', () => {
  startRound(DL3ABC);
  waitForPlayback();
  send('AGN');
  finishWord();
  tick(1);
  assert.equal(lcd(), 'Receiving…');
  withCall(DL1AGN, () => byId('trainNext').onclick());
  assert.doesNotMatch(byId('trainPos').textContent, /1 AGN/);
  waitForPlayback();
  send('DL1AGN');
  finishWord();
  tick(1);
  assert.equal(lcd(), 'Correct ✓');
});

test('Replay sends the full CQ again for the same call', () => {
  startRound(DL3ABC);
  waitForPlayback();
  byId('trainReplay').onclick();
  tick(farnsworthTimeline('DL3ABC', 25, 15).total + 500);
  assert.equal(lcd(), 'Receiving…', 'longer than the call alone');
  waitForPlayback();
  send('DL3ABC');
  finishWord();
  tick(1);
  assert.equal(lcd(), 'Correct ✓');
});

test('Farnsworth still grades spacing', () => {
  byId('trainMode').value = 'Farnsworth';
  byId('trainMode').onchange();
  waitForPlayback();
  send('A B');
  byId('trainCheck').onclick();
  assert.equal(lcd(), 'Checked');
  assert.match(copied(), /Copied: A·B/, "the spacing error stays visible");
});
