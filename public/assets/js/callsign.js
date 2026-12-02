// Prefixes in use on the bands, weighted toward the ones heard most often.
const PREFIXES = [
  'K', 'K', 'W', 'W', 'N', 'AA', 'KB', 'KD', 'WA', 'VE', 'VA',
  'DL', 'DL', 'DK', 'DJ', 'DF', 'DO', 'G', 'M', 'F', 'I', 'IK', 'EA', 'PA', 'ON', 'OE',
  'HB', 'SP', 'OK', 'OM', 'HA', 'YO', 'LZ', 'S5', '9A', 'UA', 'R', 'SM', 'LA', 'OH', 'OZ',
  'EI', 'CT', 'SV', 'JA', 'JH', 'VK', 'ZL', 'PY', 'LU', 'ZS',
];
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const FIRST_LETTERS = LETTERS.replace('Q', '');

/** Prefix, call area digit and a three letter suffix, like OE2ABC. rng is injectable for tests. */
export function makeCallsign(rng = Math.random) {
  const pick = items => items[Math.floor(rng() * items.length)];
  return pick(PREFIXES) + Math.floor(rng() * 10) + pick(FIRST_LETTERS) + pick(LETTERS) + pick(LETTERS);
}

export const cqFor = call => `CQ CQ DE ${call}`;

/** Pauses inside a callsign don't count, so the copy is compared without spaces. */
export const compactCopy = text => text.replace(/ /g, '');

/**
 * What a finished word in the copy means: 'agn' asks for a repeat, 'correct' ends the round,
 * null keeps listening. AGN counts only on its own, so DL1AGN, even with a pause before AGN, is a copy.
 */
export function readCopy(copy, call) {
  const letters = compactCopy(copy);
  if (letters === 'AGN') return 'agn';
  if (letters === call) return 'correct';
  return null;
}
