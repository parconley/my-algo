// Turns "what page am I on" into a list of items. The ranking itself is in public/algo.js.
import { buildFeed, prepare, similarity, cleanRecipe } from '../public/algo.js';

const DAY = 864e5;
let cache = { items: null };
/** The slow part (word vectors) is only redone when there are new items. */
export function prepared(items) {
  if (cache.items !== items) cache = { items, data: prepare(items) };
  return cache.data;
}

/** The same story often arrives twice: a blog and its newsletter, a video and a post about it. Their titles match, and they came out around the same time. */
const nameOf = i => { const t = (i.title ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return t.length >= 20 ? t : null; };
const names = new WeakMap();
function twinsOf(items) {
  if (!names.has(items)) { const by = new Map(); for (const i of items) { const n = nameOf(i); if (n) by.has(n) ? by.get(n).push(i) : by.set(n, [i]); } names.set(items, by); }
  return i => (names.get(items).get(nameOf(i)) ?? []).filter(o => Math.abs(o.date - i.date) < 30 * DAY);
}

const textOf = i => `${i.title} ${i.desc ?? ''} ${i.source} ${i.authors ?? ''}`.toLowerCase();
const mentions = name => { const t = new RegExp(`(?<![\\p{L}\\p{N}])${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u'); return i => t.test(textOf(i)); };

/** Everything one source gave you. For a person, that includes anything else that names them. */
export function fromSource(items, s) {
  const named = s.type === 'claude-person' ? mentions(s.name) : () => false;
  return items.filter(i => i.src?.includes(s.id) || named(i)).sort((a, b) => b.date - a.date);
}

/** view: home, source (with id), saved, liked, disliked, uplifting, shown (what For you already showed). A search looks at everything. */
export function page({ items, you, sources = [] }, { view = 'home', id, query = '', recipe, skip = [], seen = [], size = 12, like }) {
  const skipped = new Set(skip), plain = list => list.filter(i => !skipped.has(i.url)).slice(0, size).map(item => ({ item }));
  if (query) {
    const ws = query.toLowerCase().split(/\s+/).filter(Boolean), inTitle = i => ws.every(w => i.title.toLowerCase().includes(w));
    return plain(items.filter(i => { const t = textOf(i); return ws.every(w => t.includes(w)); }).sort((a, b) => inTitle(b) - inTitle(a) || b.date - a.date));
  }
  if (view === 'source') { const s = sources.find(s => s.id === id); return s ? plain(fromSource(items, s)) : []; }
  if (view === 'saved') return plain(Object.values(you.saved).sort((a, b) => b.savedAt - a.savedAt));
  const data = prepared(items), r = cleanRecipe(recipe), before = Object.keys(you.shown ?? {});
  if (view === 'shown') return plain(before.sort((a, b) => you.shown[b] - you.shown[a]).map(u => items[data.index.get(u)]).filter(Boolean));
  if (['liked', 'disliked', 'uplifting'].includes(view)) return plain(Object.entries((view === 'uplifting' ? you.feel : you.votes) ?? {}).filter(([, v]) => v.value === (view === 'disliked' ? -1 : 1)).sort((a, b) => b[1].at - a[1].at)
    .map(([url, v]) => items[data.index.get(url)] ?? v.item).filter(Boolean));

  // Anything you've passed, opened, voted on or saved is done, and so is the same story from somewhere else.
  const twins = twinsOf(items), done = new Set([...you.hidden, ...skip, ...seen, ...before, ...Object.keys(you.votes), ...Object.keys(you.feel ?? {}), ...Object.keys(you.saved ?? {})]);
  for (const u of [...done]) { const i = items[data.index.get(u)] ?? you.votes[u]?.item; if (i) for (const o of twins(i)) done.add(o.url); }
  const once = list => { const had = new Set(); return list.filter(({ item: i }) => { if (had.has(i.url)) return false; had.add(i.url); for (const o of twins(i)) had.add(o.url); return true; }); };
  const out = new Set([...done, ...(you.blocked ?? [])]);
  // The top of the page: what Claude just brought back, mixed in with your own ranking.
  const lead = skip.length || like ? [] : items.filter(i => i.pick?.at > Date.now() - 3 * DAY && !you.votes[i.url] && !you.feel?.[i.url] && !out.has(i.url) && !out.has(i.source)).sort((a, b) => b.pick.at - a.pick.at);
  const reports = lead.filter(i => i.kind === 'report').slice(0, 3), finds = lead.filter(i => i.kind !== 'report').slice(0, size / 2);
  const feed = buildFeed(data, r, { ...you, hidden: [...done, ...[...reports, ...finds].map(i => i.url)] }, { size: size + 8 }).feed;
  if (lead.length) {
    const mixed = reports.slice(0, 1).map(item => ({ item })), rest = reports.slice(1);
    for (let n = 0; mixed.length < size + 8 && (n < finds.length || n < feed.length); n++) {
      if (finds[n]) mixed.push({ item: finds[n] });
      if (feed[n]) mixed.push(feed[n]);
      if (n % 2 && rest.length) mixed.push({ item: rest.shift() });
    }
    return once(mixed).slice(0, size);
  }
  const at = data.index.get(like);
  if (at === undefined) return once(feed).slice(0, size);
  // You just liked something: lead with the two closest things you haven't seen.
  const cutoff = Date.now() - r.maxAge * DAY;
  const close = items.map((item, n) => [n === at || out.has(item.url) || out.has(item.source) || you.votes[item.url] || you.feel?.[item.url]?.value < 0 || item.date < cutoff || !(r.mix[item.kind] > 0) || (item.short && !r.shorts) ? 0 : similarity(data.vectors[at], data.vectors[n]), item])
    .filter(([s]) => s > 0.12).sort((a, b) => b[0] - a[0]).slice(0, 2)
    .map(([value, item]) => ({ item, score: value, parts: [], liked: items[at].title }));
  return once([...close, ...feed]).slice(0, size);
}

/** For the Algo page: a few hundred items to play with, and the age in days of everything. */
export function lab(items, you, now = Date.now()) {
  const recent = items.filter(i => now - i.date < 60 * DAY && i.kind !== 'report'), every = Math.max(1, Math.floor(recent.length / 500));
  const voted = new Set(Object.keys(you.votes));
  return { ages: items.map(i => Math.max(0, Math.floor((now - i.date) / DAY))), kinds: items.map(i => i.kind),
    items: recent.filter((i, n) => n % every === 0 || i.pick || voted.has(i.url)).map(({ src, avatar, img, audio, ...i }) => ({ ...i, desc: (i.desc ?? '').slice(0, 200) })) };
}

/** Up next: your For you page, minus what you've just watched. */
export function watch({ items, you, sources }, { id, recipe, seen = [] }) {
  const data = prepared(items), url = `https://www.youtube.com/watch?v=${id}`;
  const item = items[data.index.get(url)] ?? you.saved[url] ?? you.votes[url]?.item ?? you.feel?.[url]?.item;
  if (!item) throw new Error('That video isn’t in your collection any more.');
  return { item, next: page({ items, you, sources }, { recipe, seen: [...seen, url], size: 30 }).map(f => f.item) };
}
