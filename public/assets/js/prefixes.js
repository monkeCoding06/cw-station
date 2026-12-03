import { $ } from './util.js';

// callatlas, a public prefix API; the origin is also listed in connect-src in src/bootstrap.php
const LOOKUP_URL = 'https://callatlas.deploynest.at/api/v1/lookup?q=';
const FAILURES = { 400: 'Not a callsign or prefix', 429: 'Too many lookups, try again shortly' };
const cache = new Map();

/** The API answer for a prefix or callsign, or null for empty input. Throws with a message to show. */
export function lookupCall(text) {
  // drop stray slashes so a half typed "DL/" still looks up DL
  const q = text.toUpperCase().replace(/[^A-Z0-9/]/g, '').replace(/\/{2,}/g, '/').replace(/^\/|\/$/g, '');
  if (!q) return Promise.resolve(null);
  if (!cache.has(q)) cache.set(q, request(q).catch(err => { cache.delete(q); throw err; }));
  return cache.get(q);
}

async function request(q) {
  const res = await fetch(LOOKUP_URL + encodeURIComponent(q), { credentials: 'omit' }).catch(() => null);
  const body = res?.ok || res?.status === 404 ? await res.json().catch(() => null) : null;
  if (body?.status) return body;
  throw new Error(FAILURES[res?.status] ?? 'Lookup unavailable');
}

/** Readable lines for an API answer: place, local time and zones, and the home location of a portable call. */
export function describe(body, now = Date.now()) {
  if (body.status === 'unmatched') return 'No match';
  if (body.status === 'ambiguous') {
    const options = body.alternatives.map(a => a.label ?? a.dxcc?.name).join(' / ');
    return `One of: ${options}${body.alternatives_truncated ? ' …' : ''}`;
  }
  const { operating, home } = body;
  const lines = [place(operating), details(operating, now)];
  if (home && place(home) !== place(operating)) lines.push(`Home: ${place(home)}`);
  return lines.filter(Boolean).join('\n');
}

// "United States (Hawaii)": the label names the country, so name the DXCC entity when it is something else
function place(loc) {
  const entity = loc.wae_entity?.name ?? loc.dxcc?.name;
  const country = loc.country?.name ?? loc.label;
  return entity && !entity.includes(country) ? `${loc.label} (${entity})` : loc.label;
}

function details(loc, now) {
  return [
    loc.utc_offset != null && localTime(loc.utc_offset, now),
    loc.continent,
    loc.cq_zone && `CQ ${loc.cq_zone}`,
    loc.itu_zone && `ITU ${loc.itu_zone}`,
    loc.dxcc && `DXCC ${loc.dxcc.adif}`,
  ].filter(Boolean).join(' · ');
}

// the API gives standard time offsets, so daylight saving time is not applied
function localTime(offset, now) {
  const time = new Date(now + offset * 3600e3).toISOString().slice(11, 16);
  const hours = Math.trunc(Math.abs(offset));
  const minutes = Math.round((Math.abs(offset) - hours) * 60);
  return `${time} local (UTC${offset < 0 ? '-' : '+'}${hours}${minutes ? ':' + String(minutes).padStart(2, '0') : ''})`;
}

export function initPrefixLookup() {
  const input = $('prefixInput');
  const result = $('prefixResult');
  let timer;
  let latest = 0;
  let shown = null;
  const show = () => { result.textContent = shown ? describe(shown) : ''; };
  result.title = 'Local time is standard time, without daylight saving';
  setInterval(() => shown && show(), 30_000);

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const request = ++latest;
    shown = null;
    show();
    // wait for a pause in typing so each keystroke is not its own request
    timer = setTimeout(async () => {
      try {
        const body = await lookupCall(input.value);
        if (request === latest) { shown = body; show(); }
      } catch (err) {
        if (request === latest) result.textContent = err.message;
      }
    }, 300);
  });
}
