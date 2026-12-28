// Small pieces every page uses.
import { SIGNALS } from './algo.js';

/** el('p', { className: 'x' }, 'text', child) - text is always inserted as text, never as HTML. */
export function el(name, props = {}, ...kids) {
  const e = document.createElement(name);
  for (const [k, v] of Object.entries(props)) k.includes('-') ? e.setAttribute(k, v) : e[k] = v;
  e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false && k !== ''));
  return e;
}
export const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(2);
export const short = n => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
export const names = l => l.length > 2 ? `${l.slice(0, 2).join(', ')} and ${l.length - 2} more` : l.join(' and ');
export const hostOf = i => new URL(i.url).hostname.replace(/^www\./, '');

export function age(d) {
  const h = (Date.now() - d) / 36e5, n = (x, w) => plural(Math.floor(x), w) + ' ago';
  return h < 1 ? 'just now' : h < 24 ? n(h, 'hour') : h < 24 * 14 ? n(h / 24, 'day') : h < 24 * 60 ? n(h / 168, 'week') : n(h / 730, 'month');
}
/** For things found through a link we often know only when it was linked, not when it was made. */
export const linkDated = i => i.found && !i.dated;
export const when = i => i.undated ? '' : (linkDated(i) ? 'shared ' : '') + age(i.date);

const NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  up2: 'M12 7.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9zM12 2v2.500M12 19.500V22M2 12h2.500M19.500 12H22M4.900 4.900l1.800 1.800M17.300 17.300l1.800 1.800M4.900 19.100l1.800-1.800M17.300 6.700l1.800-1.800',
  down2: 'M7 19a4.500 4.500 0 0 1-.500-9A6 6 0 0 1 18 11a4 4 0 0 1-.500 8z',
  like: 'M7 11v9H3v-9zM7 11l5-8c2 0 3 1 2.500 3L13.500 10H19c1.500 0 2.300 1 2 2.500l-1.300 6C19.400 19.500 18.500 20 17.500 20H7',
  no: 'M17 13V4h4v9zM17 13l-5 8c-2 0-3-1-2.500-3l1-4H5c-1.500 0-2.300-1-2-2.500l1.300-6C4.600 4.500 5.500 4 6.500 4H17',
  heart: 'M12 20.500 4 12.500a5 5 0 0 1 8-6 5 5 0 0 1 8 6z', save: 'M6 3h12v18l-6-5-6 5z', share: 'M12 15V3M7 8l5-5 5 5M4 14v7h16v-7',
  why: 'M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4', hide: 'M6 6l12 12M18 6 6 18', play: 'M8 5v14l11-7z',
  reply: 'M4 5h16v11H11l-5 4v-4H4z', repost: 'M5 9l3-4 3 4M8 5v10a3 3 0 0 0 3 3h3M19 15l-3 4-3-4M16 19V9a3 3 0 0 0-3-3h-3', repo: 'M6 3h13v18H8a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2M5 18a3 3 0 0 1 3-3h11',
  x: 'M4 4l16 16M20 4 4 20', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', up: 'M12 5 4 18h16z',
};
export function icon(name) {
  const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', `icon i-${name}`); s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICONS[name]); s.append(p);
  return s;
}

const shape = (name, attrs, ...kids) => { const s = document.createElementNS(NS, name); for (const k in attrs) s.setAttribute(k, attrs[k]); s.append(...kids); return s; };
/** A quiet landscape, drawn from a name. The same name always gives the same place. */
export function scene(name) {
  let h = 2166136261; for (const c of name) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  const rand = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h ^= h >>> 13; return (h >>> 0) / 4294967296; };
  for (let n = 0; n < 4; n++) rand();
  // sky top, sky bottom, sun, then hills from far to near
  const [top, low, sun, ...hills] = [
    ['#dfe9e8', '#f5efe2', '#fffaf0', '#b9cfc8', '#8fb0a5', '#5f8a7c', '#365f52'], ['#27384a', '#7f95a6', '#f3ead2', '#5f7a8c', '#456072', '#2f4757', '#1c2f3c'],
    ['#f0d9c8', '#f8efe4', '#fffdf8', '#dcb8a6', '#b98d80', '#855f5c', '#523d42'], ['#cfdcea', '#eef3f6', '#ffffff', '#a9bfd3', '#7f9cb6', '#577693', '#34506b'],
    ['#e6e4cf', '#f6f4e8', '#fffef6', '#c5c79f', '#9aa576', '#6b7d55', '#43563c'], ['#3b3550', '#a88f9f', '#f7e6cf', '#7d6b86', '#5c4f6d', '#423a56', '#2a2640'],
  ][Math.floor(rand() * 6)];
  const id = `sky${Math.floor(rand() * 1e9)}`, W = 320, H = 180;
  const svg = shape('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid slice', class: 'scene', 'aria-hidden': 'true' },
    shape('defs', {}, shape('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }, shape('stop', { offset: 0, 'stop-color': top }), shape('stop', { offset: 0.8, 'stop-color': low }))),
    shape('rect', { width: W, height: H, fill: `url(#${id})` }), shape('circle', { cx: 50 + rand() * 220, cy: 34 + rand() * 46, r: 11 + rand() * 13, fill: sun }));
  hills.forEach((fill, n) => {
    const base = 88 + n * 23, tall = 24 - n * 3, a = rand() * 7, b = rand() * 7, f = 0.011 + rand() * 0.012;
    let d = `M0 ${H}`;
    for (let x = 0; x <= W; x += 8) d += ` L${x} ${(base - tall * (Math.sin(x * f + a) + 0.45 * Math.sin(x * f * 2.7 + b))).toFixed(1)}`;
    svg.append(shape('path', { d: `${d} L${W} ${H}Z`, fill }));
  });
  return svg;
}

export function knob({ name, help, value, min, max, step, show = String, set }) {
  const out = el('output', {}, show(value)), input = el('input', { type: 'range', min, max, step, 'aria-label': name });
  input.value = value;
  input.oninput = () => { const v = Number(input.value); out.textContent = show(v); set(v); };
  return el('div', { className: 'knob' }, el('span', {}, name), out, input, help && el('p', { className: 'help' }, help));
}

const wordName = w => w.startsWith('from:') ? `the source ${w.slice(5)}` : `“${w}”`;
/** What a signal noticed, in words. */
export function note(p, item) {
  switch (p.id) {
    case 'taste': return p.note[0]?.[2] === 'vote'
      ? `Closest to: ${p.note.map(([t, s]) => `${t} (${s > 0 ? 'liked' : 'disliked'})`).join('; ')}`
      : `Because of your votes on ${p.note.slice(0, 3).map(([w]) => wordName(w)).join(', ')}`;
    case 'feel': return p.note[0]?.[2] === 'vote'
      ? `Closest to: ${p.note.map(([t, s]) => `${t} (${s > 0 ? 'uplifting' : 'draining'})`).join('; ')}`
      : `Because of what you called uplifting or draining: ${p.note.slice(0, 3).map(([w]) => wordName(w)).join(', ')}`;
    case 'claude': return p.note;
    case 'topics': return `Matches your interest in ${names(p.note)}`;
    case 'trusted': return `Shared by ${names(p.note)}`;
    case 'small': return p.note < 1 ? 'Posts less than once a week' : `Posts about ${plural(Math.round(p.note), 'time')} a week`;
    case 'fresh': return linkDated(item) ? `Shared ${age(item.date)}` : p.note < 1 ? 'Less than a day old' : `${plural(Math.floor(p.note), 'day')} old`;
    case 'crowd': return `${plural(p.note, item.popOf?.replace(/s$/, '') ?? 'point', item.popOf ?? 'points')}, higher than ${Math.round(p.value * 100)}% here`;
    case 'heat': return p.note.length ? `Heated words: ${p.note.join(', ')}` : 'Capitals or exclamation marks';
  }
}

/** Bars from a center line: blue raises, red lowers. The numbers are always printed too. */
export function bars(rows, { plus } = {}) {
  const top = Math.max(...rows.map(r => Math.abs(r.value)), 0.01);
  return el('div', { className: plus ? 'bars plus' : 'bars' }, rows.flatMap(r => {
    const bar = el('div', { className: r.value < 0 ? 'bar neg' : 'bar' });
    bar.style.width = `${Math.abs(r.value) / top * (plus ? 100 : 50)}%`;
    const cls = r.total ? 'total' : '';
    return [el('span', { className: cls }, r.name), el('div', { className: 'track' }, r.total ? '' : bar), el('span', { className: `num ${cls}` }, r.text ?? signed(r.value)), r.note && el('span', { className: 'note' }, r.note)];
  }));
}
export const breakdown = f => bars([
  ...[...f.parts].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).map(p => ({ name: SIGNALS[p.id].name, value: p.amount, note: note(p, f.item) })),
  { name: 'Score', value: f.score, total: true }]);
