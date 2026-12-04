import { hooks, clearMonitor, setKeyingSpeed, setInputEnabled, commitLetter, getDecodedText } from './keyer.js';
import { $ } from './util.js';
import { countTrainCopy } from './awards.js';
import { ALPHABET, PATTERNS, prettify, textToKeying, farnsworthTimeline, normalizeText } from './morse.js';
import { enableAudio, keyingToRuns, playRuns, stopAllVoices } from './audio.js';
import { setExtraSignals } from './rooms.js';
import { sample, startBand, stopBand, STATION_COUNT } from './tunehunt.js';
import { compactCopy, cqFor, makeCallsign, readCopy } from './callsign.js';
import { describe, lookupCall } from './prefixes.js';

/*
 * Guided receive trainer.
 *
 *   Alphabetical  A-Z
 *   Koch          the LCWO/Koch order, one new character at a time
 *   Both show one character with its pattern, play it, and score each keyed
 *   letter: correct advances, wrong replays the same character.
 *
 *   Farnsworth    a listening exercise. A short multiword group is played
 *                 with ARRL/PARIS spacing (character speed + effective speed),
 *                 hidden from the screen. Copy it with the paddles, then
 *                 press Check copy.
 *
 *   Callsign Copy CQ CQ DE <call> with the same timing. Key the call back, or AGN
 *                 for a repeat of the call. A correct call is confirmed at the
 *                 word boundary; Check copy grades an unfinished attempt.
 *
 *   Tune in       several simulated stations on different frequencies and
 *                 speeds. Tune to them by ear and write notes; nothing is checked.
 */

const SEQUENCES = {
  Alphabetical: [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
  Koch: [...'KMRSUAPTLOWI.NJEF0Y,VG5/Q9ZH38B?427C1D6X'],
  Farnsworth: [...ALPHABET],
};
const DEFAULT_CHAR_WPM = 20;
const DEFAULT_EFF_WPM = 10;
const START_KNOWN = 6;
const COUNT_STEP_MS = 1100;   // the server credits one training copy per second

const ADVANCE_DELAY_MS = 300;
const WRONG_REPLAY_DELAY_MS = 400;

let method = '';
let sequence = [];
let index = 0;
let wrong = 0;
let timer, litTimer;

// Farnsworth exercise state
let gen = 0;                  // bumped on every cancel so stale callbacks do nothing
let phase = 'idle';           // idle | receiving | copying | checked
let exercise = '';
let known = START_KNOWN;
let countTimers = [];
let copyOk = false;

// Callsign Copy round
let call = '';
let repeats = 0;

const isFarnsworth = () => method === 'Farnsworth';
const isCallsign = () => method === 'Callsign Copy';
const isCopyExercise = () => isFarnsworth() || isCallsign();
const isListen = () => method === 'Single letters';
const isTune = () => method === 'Tune in';
const isTyping = () => isListen() || isTune();

// Single letters: one random hidden letter at a time
let target = '';
let right = 0;
const charWpm = () => +$('trainSpeed').value;
const effWpm = () => Math.min(+$('trainEff').value, charWpm());
const current = () => sequence[index];
const active = () => sequence.length > 0 && index < sequence.length;

/** Two short words from the first `count` characters; rng is injectable for tests. */
export function makeExercise(count = known, rng = Math.random) {
  const pool = SEQUENCES.Farnsworth.slice(0, Math.min(count, SEQUENCES.Farnsworth.length));
  const word = () => Array.from({ length: 2 + Math.floor(rng() * 3) }, () => pool[Math.floor(rng() * pool.length)]).join('');
  return `${word()} ${word()}`;
}

function cancelPlayback() {
  gen++;
  clearTimeout(timer);
  clearTimeout(litTimer);
  countTimers.forEach(clearTimeout);
  countTimers = [];
  stopBand();
  stopAllVoices();
  $('trainLcd').classList.remove('lit', 'receiving');
}

function setFarnsworthUi(on) {
  $('trainEffGroup').hidden = !on;
  $('trainCheck').hidden = !on;
  $('trainNext').hidden = !on;
  $('trainCopy').hidden = !on;
  $('trainMorse').hidden = on;
  $('trainLcd').classList.toggle('exercise', on);
}

/* ======================= per-character methods ======================= */

function play() {
  cancelPlayback();
  if (!active()) return;
  enableAudio();
  const { end } = playRuns(keyingToRuns(textToKeying(current()), 1200 / charWpm()));
  const remaining = Math.max(0, end - performance.now());
  $('trainLcd').classList.add('lit');
  litTimer = setTimeout(() => $('trainLcd').classList.remove('lit'), remaining);
}

function playTarget() {
  cancelPlayback();
  if (!target) return;
  enableAudio();
  const { end } = playRuns(keyingToRuns(textToKeying(target), 1200 / charWpm()));
  $('trainLcd').classList.add('lit');
  litTimer = setTimeout(() => $('trainLcd').classList.remove('lit'), Math.max(0, end - performance.now()));
}

function showListen(status) {
  $('trainChar').textContent = '?';
  $('trainPos').textContent = `Single letters · ${right} right · ${wrong} wrong`;
  $('trainStatus').textContent = status;
  $('trainReplay').disabled = !target;
  $('trainRestart').disabled = false;
}

function nextLetter() {
  cancelPlayback();
  target = SEQUENCES.Alphabetical[Math.floor(Math.random() * 26)];
  clearMonitor();
  showListen('Type the letter you heard');
  playTarget();
}

function copyListen(char) {
  if (!target) return;
  if (char === target) {
    right++;
    countTrainCopy();
    cancelPlayback();
    showListen(`Correct - it was ${target}`);
    target = '';
    timer = setTimeout(nextLetter, 900);
  } else {
    wrong++;
    showListen(`Not ${char} - listen again`);
    cancelPlayback();
    timer = setTimeout(playTarget, WRONG_REPLAY_DELAY_MS);
  }
}

/** Tune in borrows the receiver rig. Its waterfall is optional and off by default. */
function showRig(on) {
  const rig = $('rxRig');
  rig.hidden = !on;
  const fall = !on || $('trainFall').checked;
  rig.querySelector('.scope').hidden = !fall;
  rig.querySelector('.scale').hidden = !fall;
  document.querySelector('.training').classList.toggle('tune', on);
}

function show(status) {
  if (isTune()) { $('trainRestart').disabled = false; return; }
  if (isListen()) { showListen(status); return; }
  const done = sequence.length > 0 && !active();
  $('trainChar').textContent = done ? '✓' : active() ? current() : '–';
  $('trainMorse').textContent = active() ? prettify(PATTERNS[ALPHABET.indexOf(current())]).split('').join(' ') : '\u00a0';
  $('trainPos').textContent = sequence.length ? `${method} ${Math.min(index + 1, sequence.length)} / ${sequence.length}` : '\u00a0';
  $('trainStatus').textContent = status;
  $('trainReplay').disabled = !active();
  $('trainRestart').disabled = sequence.length === 0;
}

function copy(char) {
  if (!active()) return;
  if (char === current()) {
    index++;
    countTrainCopy();
    cancelPlayback();
    if (active()) {
      show('Correct');
      timer = setTimeout(play, ADVANCE_DELAY_MS);
    } else {
      show(`Complete - ${sequence.length} characters, ${wrong} wrong. Restart to go again`);
      $('trainRestart').focus();
    }
  } else {
    wrong++;
    show(`Not ${char} - listen again`);
    cancelPlayback();
    timer = setTimeout(play, WRONG_REPLAY_DELAY_MS);
  }
}

/* ======================= Farnsworth exercise ======================= */

const typedText = () => normalizeText(getDecodedText().replace(/□/g, '?'));

function showCopy(expected, typed = typedText()) {
  const box = $('trainCopy');
  box.textContent = '';
  if (expected === undefined) {
    box.textContent = typed ? `Copied: ${typed}` : '';
    return;
  }
  const mark = text => {
    const miss = document.createElement('span');
    miss.className = 'miss';
    miss.textContent = text;
    box.append(miss);
  };
  box.append(`Sent:   ${expected}\nCopied: `);
  [...typed].forEach((c, i) => (c === expected[i] ? box.append(c) : mark(c === ' ' ? '·' : c)));
  if (typed.length < expected.length) mark('_'.repeat(expected.length - typed.length));
}

function showExercise(status) {
  const enabled = {
    trainReplay: phase === 'copying' || phase === 'checked',
    trainCheck: phase === 'copying',
    trainNext: phase === 'copying' || phase === 'checked' || (isCallsign() && phase === 'receiving'),
  };
  for (const [id, on] of Object.entries(enabled)) $(id).disabled = !on;
  $('trainRestart').disabled = false;
  const checked = isCallsign() ? (copyOk ? 'Correct ✓' : 'Not quite') : 'Checked';
  $('trainChar').textContent = { receiving: 'Receiving…', copying: 'Copy with your paddles', checked }[phase] ?? '–';
  $('trainPos').textContent = isCallsign()
    ? `Callsign Copy · chars ${charWpm()} WPM · effective ${effWpm()} WPM · TX ${$('speed').value} WPM · ${repeats} AGN`
    : `Farnsworth · chars ${charWpm()} WPM · effective ${effWpm()} WPM · ${known} characters`;
  $('trainStatus').textContent = status;
}

/** Plays `text` with the input closed, so the trainer is never copied as the learner's keying. */
function receive(text, status) {
  cancelPlayback();
  clearMonitor();
  $('trainCopy').textContent = '';
  phase = 'receiving';
  setInputEnabled(false);
  showExercise(status);
  enableAudio();
  const mine = gen;
  const { runs } = farnsworthTimeline(text, charWpm(), effWpm());
  const { end } = playRuns(runs);
  $('trainLcd').classList.add('receiving');
  timer = setTimeout(() => {
    if (mine !== gen) return;
    $('trainLcd').classList.remove('receiving');
    phase = 'copying';
    setInputEnabled(true);
    showExercise(isCallsign() ? 'Key the callsign, or AGN for a repeat' : 'Key what you heard, then press Check copy');
    $('padDit').focus();
  }, Math.max(0, end - performance.now()));
}

function startExercise(fresh) {
  if (isCallsign() && (fresh || !call)) {
    call = makeCallsign();
    repeats = 0;
  }
  if (fresh || !exercise) exercise = isCallsign() ? cqFor(call) : makeExercise();
  receive(exercise, 'Listen to the whole transmission');
}

function onCopyWord() {
  if (!isCallsign() || phase !== 'copying') return;
  const action = readCopy(typedText(), call);
  if (action === 'agn') {
    repeats++;
    receive(call, 'AGN - here is the callsign again');
  } else if (action === 'correct') {
    checkCopy();
  }
}

function checkCopy() {
  if (phase !== 'copying') return;
  commitLetter();
  const expected = isCallsign() ? call : exercise;
  const typed = isCallsign() ? compactCopy(typedText()) : typedText();
  copyOk = typed === expected;
  phase = 'checked';
  setInputEnabled(false);
  showCopy(expected, typed);
  if (isCallsign()) {
    $('trainCopy').append(`\nAGN:    ${repeats}`);
    const mine = gen;
    lookupCall(call).then(body => {
      if (body && mine === gen) $('trainCopy').append(`\nFrom:   ${describe(body).replace(/\n/g, '\n        ')}`);
    }, () => {});
  }
  if (copyOk) {
    const n = expected.replace(/ /g, '').length;
    for (let i = 0; i < n; i++) countTimers.push(setTimeout(countTrainCopy, i * COUNT_STEP_MS));
    if (isFarnsworth()) known = Math.min(known + 1, SEQUENCES.Farnsworth.length);
    showExercise(isCallsign() ? 'Correct - press Next for a new station' : 'Correct - press Next, or raise the effective speed first');
  } else {
    showExercise('Not quite - compare, then Replay or Next');
  }
  $('trainNext').focus();
}

/** Keeps effective <= character speed, so effective is the knob that gives way. */
function syncSpeeds() {
  const c = $('trainSpeed'), e = $('trainEff');
  if (+e.value <= +c.value) return;
  e.value = c.value;
  e.dispatchEvent(new Event('input'));
}

/* ======================= common ======================= */

function updateLabels() {
  $('trainSpeedOut').value = charWpm() + ' WPM';
  $('trainEffOut').value = effWpm() + ' WPM';
  $('trainVolOut').value = $('vol').value + '%';
}

function begin() {
  cancelPlayback();
  index = 0;
  wrong = 0;
  clearMonitor();
  setInputEnabled(!isTyping());
  if (isTune()) {
    startBand();
    show();
    $('trainNotes').focus();
    return;
  }
  if (isCopyExercise()) {
    known = START_KNOWN;
    exercise = call = '';
    startExercise(true);
    return;
  }
  if (isListen()) {
    right = 0;
    target = '';
    nextLetter();
    $('trainType').value = '';
    $('trainType').focus();
    return;
  }
  show('Send the character with your paddles');
  $('padDit').focus();
  play();
}

function chooseMethod(name) {
  cancelPlayback();
  method = name;
  sequence = SEQUENCES[name] ?? [];
  phase = 'idle';
  setInputEnabled(!isTyping());
  setFarnsworthUi(isCopyExercise());
  $('speed').closest('label').hidden = !isCallsign();
  $('trainType').closest('.type-box').hidden = !isListen();
  $('trainNotesBox').hidden = !isTune();
  $('trainFallLabel').hidden = !isTune();
  showRig(isTune());
  $('trainSpeedGroup').hidden = isTune();
  $('trainReplay').hidden = isTune();
  $('trainRestart').textContent = isTune() ? 'New band' : 'Restart';
  document.querySelector('.keyer').classList.toggle('typing', isTyping());
  $('trainMorse').hidden = isCopyExercise() || isTyping();
  hooks.letter = isCopyExercise() || isTune() ? () => {} : isListen() ? copyListen : copy;
  // Farnsworth and Callsign Copy are answered at the learner's own sending speed
  setKeyingSpeed(isCopyExercise() ? undefined : () => 1200 / charWpm());
  if (isFarnsworth()) {
    $('trainSpeed').value = DEFAULT_CHAR_WPM;
    $('trainEff').value = DEFAULT_EFF_WPM;
    $('trainSpeed').dispatchEvent(new Event('input'));
    $('trainEff').dispatchEvent(new Event('input'));
  }
  if (isTune()) $('trainNotes').value = '';
  updateLabels();
  begin();
}

export function initTraining() {
  setExtraSignals(sample);
  $('trainFall').addEventListener('change', () => showRig(isTune()));
  $('trainMode').onchange = () => chooseMethod($('trainMode').value);
  $('trainReplay').onclick = () => {
    if (isListen()) { clearMonitor(); playTarget(); $('trainType').focus(); return; }
    if (isCopyExercise()) { startExercise(false); return; }
    clearMonitor();
    play();
    $('padDit').focus();
  };
  $('trainType').addEventListener('input', () => {
    const field = $('trainType');
    const char = field.value.slice(-1).toUpperCase();
    field.value = '';
    if (isListen() && /[A-Z]/.test(char)) copyListen(char);
  });
  $('trainRestart').onclick = begin;
  $('trainCheck').onclick = checkCopy;
  $('trainNext').onclick = () => startExercise(true);

  $('trainSpeed').addEventListener('input', () => {
    syncSpeeds();
    updateLabels();
    if (isCopyExercise()) showExercise($('trainStatus').textContent);
    else { show($('trainStatus').textContent); if (active()) play(); }
  });
  $('trainEff').addEventListener('input', () => {
    syncSpeeds();
    updateLabels();
    if (isCopyExercise()) showExercise($('trainStatus').textContent);
  });
  $('speed').addEventListener('input', () => { if (isCallsign()) showExercise($('trainStatus').textContent); });
  $('vol').addEventListener('input', updateLabels);
  updateLabels();
}

export function enterTraining() {
  leaveTraining();
  hooks.text = () => { if (isCopyExercise() && phase === 'copying') showCopy(); };
  // The keyer can report a word boundary from inside a key-down; act once it has finished
  hooks.word = () => {
    const mine = gen;
    setTimeout(() => { if (mine === gen) onCopyWord(); });
  };
}

export function leaveTraining() {
  cancelPlayback();
  method = '';
  sequence = [];
  index = wrong = right = 0;
  target = '';
  phase = 'idle';
  exercise = call = '';
  repeats = 0;
  $('trainMode').value = '';
  hooks.letter = () => {};
  hooks.text = () => {};
  hooks.word = () => {};
  setKeyingSpeed();
  setInputEnabled(true);
  setFarnsworthUi(false);
  $('speed').closest('label').hidden = true;
  $('trainNotesBox').hidden = true;
  $('trainNotes').value = '';
  $('trainCopy').textContent = '';
  $('trainFallLabel').hidden = true;
  $('trainFall').checked = false;
  showRig(false);
  $('trainSpeedGroup').hidden = false;
  $('trainReplay').hidden = false;
  $('trainRestart').textContent = 'Restart';
  $('trainType').closest('.type-box').hidden = true;
  document.querySelector('.keyer').classList.remove('typing');
  clearMonitor();
  updateLabels();
  show('Choose a method');
}
