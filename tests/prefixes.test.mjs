import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe } from '../public/assets/js/prefixes.js';

const NOON_UTC = Date.UTC(2026, 11, 3, 12, 0);

const loc = (label, extra = {}) => ({
  label, country: { name: label.split(' · ')[0] }, dxcc: { name: label.split(' · ')[0], adif: 1 },
  wae_entity: null, continent: 'EU', cq_zone: 15, itu_zone: 28, utc_offset: 1, ...extra,
});
const matched = (operating, home = null) => ({ status: 'matched', operating, home, alternatives: [] });

test('a callsign shows its place, local time, zones and DXCC number', () => {
  const body = matched(loc('Austria · Salzburg', { dxcc: { name: 'Austria', adif: 206 } }));
  assert.equal(describe(body, NOON_UTC), 'Austria · Salzburg\n13:00 local (UTC+1) · EU · CQ 15 · ITU 28 · DXCC 206');
});

test('negative and half hour offsets are shown as such', () => {
  assert.match(describe(matched(loc('United States', { utc_offset: -5 })), NOON_UTC), /07:00 local \(UTC-5\)/);
  assert.match(describe(matched(loc('India', { utc_offset: 5.5 })), NOON_UTC), /17:30 local \(UTC\+5:30\)/);
});

test('a portable call shows where it operates and where it is from', () => {
  const body = matched(
    loc('Germany', { dxcc: { name: 'Fed. Rep. of Germany', adif: 230 } }),
    loc('Austria · Salzburg', { dxcc: { name: 'Austria', adif: 206 } }),
  );
  const lines = describe(body, NOON_UTC).split('\n');
  assert.equal(lines[0], 'Germany');
  assert.equal(lines[2], 'Home: Austria · Salzburg');
});

test('a DXCC entity inside a country is named next to it', () => {
  const hawaii = loc('United States', { dxcc: { name: 'Hawaii', adif: 110 }, utc_offset: -10 });
  const body = matched(hawaii, loc('United States', { utc_offset: -5 }));
  const lines = describe(body, NOON_UTC).split('\n');
  assert.equal(lines[0], 'United States (Hawaii)');
  assert.equal(lines[2], 'Home: United States');
});

test('maritime mobile has no local time or zones', () => {
  const sea = { label: 'Maritime mobile', country: null, dxcc: null, wae_entity: null,
    continent: null, cq_zone: null, itu_zone: null, utc_offset: null };
  assert.equal(describe(matched(sea, loc('Austria · Salzburg')), NOON_UTC), 'Maritime mobile\nHome: Austria · Salzburg');
});

test('ambiguous and unknown prefixes', () => {
  const ambiguous = { status: 'ambiguous', alternatives: [{ label: 'United States' }, { label: 'Alaska' }], alternatives_truncated: true };
  assert.equal(describe(ambiguous), 'One of: United States / Alaska …');
  assert.equal(describe({ status: 'unmatched' }), 'No match');
});
