import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// A discrete-event clock standing in for performance.now() and setTimeout.
let now = 0, nextId = 1;
const tasks = new Map();
globalThis.setTimeout = (fn, ms = 0) => { const id = nextId++; tasks.set(id, { at: now + Math.max(0, ms), fn }); return id; };
globalThis.clearTimeout = id => tasks.delete(id);
globalThis.setInterval = () => 0;
globalThis.clearInterval = () => {};
Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });

function runUntil(end) {
  for (;;) {
    let next = null;
    for (const [id, task] of tasks) if (!next || task.at < next[1].at || (task.at === next[1].at && id < next[0])) next = [id, task];
    if (!next || next[1].at > end) break;
    tasks.delete(next[0]);
    now = next[1].at;
    next[1].fn();
  }
  now = end;
}

// Just enough DOM to run the real keyer.js.
const elements = new Map();
const element = id => {
  if (!elements.has(id)) {
    elements.set(id, {
      id, value: '', textContent: '', hidden: false, attributes: {},
      parentElement: { hidden: true },
      classList: { add() {}, remove() {}, toggle() {} },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener() {}, setPointerCapture() {},
    });
  }
  return elements.get(id);
};
element('speed').value = '20';      // 60 ms unit
const UNIT = 60;

const listeners = {};
globalThis.window = { addEventListener: (type, fn) => (listeners[type] ??= []).push(fn), removeEventListener() {} };
globalThis.document = {
  getElementById: element,
  querySelector: () => null,
  addEventListener() {},
  body: { classList: { toggle() {} } },
};

const param = () => ({ value: 0, setTargetAtTime() {}, cancelScheduledValues() {} });
const node = extra => ({ connect: next => next, ...extra });
globalThis.AudioContext = class {
  currentTime = 0;
  state = 'running';
  destination = node();
  createOscillator() { return node({ frequency: param(), start() {} }); }
  createGain() { return node({ gain: param() }); }
  createDynamicsCompressor() { return node({ threshold: param(), knee: param(), ratio: param() }); }
};

// A USB paddle on Web Serial: the test pushes firmware bytes into its read stream.
let pushSerial;
const serialPort = {
  async open() {},
  async close() {},
  writable: { getWriter: () => ({ write: () => Promise.resolve(), releaseLock() {} }) },
  readable: {
    getReader: () => ({
      read: () => new Promise(resolve => { pushSerial = text => resolve(text === null ? { done: true } : { value: Buffer.from(text), done: false }); }),
      releaseLock() {},
    }),
  },
};
Object.defineProperty(globalThis, 'navigator', { value: { serial: { requestPort: async () => serialPort } }, configurable: true });

const keyer = await import('../public/assets/js/keyer.js');
keyer.initKeyer();

let edges = [];
keyer.hooks.key = (on, at) => edges.push([on ? 'down' : 'up', at]);

const fire = (type, code) => {
  for (const fn of listeners[type]) fn({ type, code, repeat: false, target: { matches: () => false }, preventDefault() {}, stopImmediatePropagation() {} });
};
const press = (code, at) => { runUntil(at); fire('keydown', code); };
const release = (code, at) => { runUntil(at); fire('keyup', code); };
const DIT = 'KeyZ', DAH = 'KeyX';

function useMode(mode) {
  element('mode').value = mode;
  element('mode').onchange();
  tasks.clear();
  now = 0;
  edges = [];
}

/** Key-down marks as [start, length] pairs, relative to the first key-down. */
function marks() {
  const out = [];
  for (let i = 0; i < edges.length; i += 2) {
    assert.equal(edges[i][0], 'down');
    if (edges[i + 1]) assert.equal(edges[i + 1][0], 'up');
    out.push([edges[i][1], edges[i + 1] ? edges[i + 1][1] - edges[i][1] : null]);
  }
  return out;
}

beforeEach(() => useMode('Iambic B'));

test('iambic B squeeze alternates and adds the opposite element after release', () => {
  press(DIT, 0);
  press(DAH, 10);
  release(DIT, 200);
  release(DAH, 200);
  runUntil(2000);
  // dit, dah, then iambic B completes with a dit
  assert.deepEqual(marks(), [[0, UNIT], [2 * UNIT, 3 * UNIT], [6 * UNIT, UNIT]]);
  runUntil(3000);
  assert.equal(keyer.getDecodedText(), 'R ');
});

test('iambic A stops when the squeeze is released', () => {
  useMode('Iambic A');
  press(DIT, 0);
  press(DAH, 10);
  release(DIT, 200);
  release(DAH, 200);
  runUntil(3000);
  assert.deepEqual(marks(), [[0, UNIT], [2 * UNIT, 3 * UNIT]]);
  assert.equal(keyer.getDecodedText(), 'A ');
});

test('straight key follows the key exactly, on either paddle', () => {
  useMode('Straight key');
  assert.equal(element('padDah').hidden, true);
  press(DIT, 0);
  release(DIT, 70);
  press(DAH, 140);
  release(DAH, 330);
  runUntil(2000);
  assert.deepEqual(marks(), [[0, 70], [140, 190]]);
  assert.equal(keyer.getDecodedText(), 'A ');
});

test('sideswiper keys while either contact is closed and decodes by mark length', () => {
  useMode('Sideswiper');
  assert.equal(element('padDah').hidden, false);
  assert.equal(element('padDit').attributes['aria-label'], 'Left');
  assert.equal(element('padDah').attributes['aria-label'], 'Right');
  // N = dah dit, swung left then right
  press(DIT, 0);
  release(DIT, 190);
  press(DAH, 250);
  release(DAH, 310);
  runUntil(2000);
  assert.deepEqual(marks(), [[0, 190], [250, 60]]);
  assert.equal(keyer.getDecodedText(), 'N ');
});

test('bug sends timed dits while the dit side is held and finishes the last one', () => {
  useMode('Bug');
  press(DIT, 0);
  release(DIT, 5 * UNIT + 10);  // released during the third dit
  runUntil(2000);
  assert.deepEqual(marks(), [[0, UNIT], [2 * UNIT, UNIT], [4 * UNIT, UNIT]]);
  assert.equal(keyer.getDecodedText(), 'S ');
});

test('bug dah side is manual', () => {
  useMode('Bug');
  press(DAH, 0);
  release(DAH, 400);
  runUntil(2000);
  assert.deepEqual(marks(), [[0, 400]]);
  assert.equal(keyer.getDecodedText(), 'T ');
});

test('bug pauses dits while the dah side is held and resumes one unit after', () => {
  useMode('Bug');
  // B = dah dit dit dit, with the dit side pressed before the dah is let go
  press(DAH, 0);
  press(DIT, 150);
  release(DAH, 190);
  release(DIT, 190 + 5 * UNIT + 10);
  runUntil(2000);
  assert.deepEqual(marks(), [[0, 190], [190 + UNIT, UNIT], [190 + 3 * UNIT, UNIT], [190 + 5 * UNIT, UNIT]]);
  assert.equal(keyer.getDecodedText(), 'B ');
});

test('bug: dah pressed during a dit stream takes over the key', () => {
  useMode('Bug');
  // V = dit dit dit dah
  press(DIT, 0);
  release(DIT, 4 * UNIT + 10);
  press(DAH, 6 * UNIT);
  release(DAH, 6 * UNIT + 200);
  runUntil(3000);
  assert.deepEqual(marks(), [[0, UNIT], [2 * UNIT, UNIT], [4 * UNIT, UNIT], [6 * UNIT, 200]]);
  assert.equal(keyer.getDecodedText(), 'V ');
});

test('changing mode mid-element releases the key', () => {
  useMode('Bug');
  press(DIT, 0);
  runUntil(UNIT / 2);
  assert.equal(keyer.isKeyDown(), true);
  element('mode').value = 'Iambic B';
  element('mode').onchange();
  assert.equal(keyer.isKeyDown(), false);
  runUntil(2000);
  assert.equal(keyer.isKeyDown(), false);
});

test('the USB paddle keys every mode', async () => {
  const connected = element('serialKey').onclick();
  for (let i = 0; i < 5; i++) await Promise.resolve();
  const send = async (text, at) => {
    runUntil(at);
    pushSerial(text);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  useMode('Iambic B');
  await send('a', 0);
  await send('A', 10);
  runUntil(1000);
  assert.deepEqual(marks(), [[0, UNIT]]);

  useMode('Bug');
  await send('a', 0);
  await send('A', 3 * UNIT + 10);
  await send('b', 5 * UNIT);
  await send('B', 5 * UNIT + 200);
  runUntil(1500);
  assert.deepEqual(marks(), [[0, UNIT], [2 * UNIT, UNIT], [5 * UNIT, 200]]);
  assert.equal(keyer.getDecodedText(), 'U ');

  useMode('Sideswiper');
  await send('b', 0);
  await send('B', 200);
  await send('a', 260);
  await send('A', 320);
  runUntil(1500);
  assert.deepEqual(marks(), [[0, 200], [260, 60]]);
  assert.equal(keyer.getDecodedText(), 'N ');

  useMode('Straight key');
  await send('a', 0);
  await send('A', 60);
  runUntil(1500);
  assert.deepEqual(marks(), [[0, 60]]);

  await element('serialKey').onclick();   // disconnect
  pushSerial(null);
  await connected;
});
