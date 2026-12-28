// Gathers items, keeps your choices in ./data, serves the page. All ranking happens in public/algo.js.
import http from 'node:http';
import { readFile, readdir, writeFile, rename, mkdir, stat } from 'node:fs/promises';
import { readKey, summarize, summarizeAudio } from './src/summary.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gather } from './src/gather.js';
import { page, watch, lab, fromSource } from './src/feed.js';
import { read, peek } from './src/read.js';
import { TYPES as KINDS_OF_SOURCE, upgrade } from './src/sources.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.MY_ALGO_DATA ?? path.join(ROOT, 'data');
const PORT = Number(process.env.PORT ?? 4747);
const STALE = 3 * 36e5;
await mkdir(DATA, { recursive: true });

const load = async (name, fallback) => {
  let text;
  try { text = await readFile(path.join(DATA, name), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
  return JSON.parse(text); // a damaged file should stop us, not be silently replaced
};
const queues = {};
const save = (name, value) => queues[name] = (queues[name] ?? Promise.resolve()).catch(() => {}).then(async () => {
  const file = path.join(DATA, name);
  await writeFile(file + '.tmp', JSON.stringify(value, null, name === 'items.json' ? 0 : 2));
  await rename(file + '.tmp', file);
});

if (!await stat(path.join(DATA, 'sources.json')).catch(() => null)) await save('sources.json', upgrade(JSON.parse(await readFile(path.join(ROOT, 'defaults/sources.json'), 'utf8'))));
let sources = [], answers = { at: 0, answers: {}, errors: {} }, pool = null, you;
let store = await load('items.json', { at: 0, items: [], report: {} });
if (Array.isArray(store.report)) store.report = {};

// These files can also be changed from outside: by the commands in src/, by Claude Code, or by hand.
const ages = {};
async function reread(name, use) {
  const age = await stat(path.join(DATA, name)).then(s => s.mtimeMs, () => 0);
  if (age === ages[name]) return;
  use(await load(name, null)); ages[name] = age;
}
async function look() {
  await reread('sources.json', v => { sources = upgrade(v).sources; pool = null; });
  await reread('answers.json', v => { if (v) answers = v; pool = null; });
  await reread('you.json', v => { you = { votes: {}, feel: {}, hidden: [], topics: [], muted: [], blocked: [], recipes: [], saved: {}, current: null, ...v }; });
}
await look();
/** What For you has already put in front of you, and when. It isn't used to guess your taste, only to not repeat itself. */
let shown = await load('shown.json', {});
/** Summaries of videos and episodes, kept so each is only ever asked about once. */
const summaries = await load('summaries.json', {}), asking = new Map();

const reportItem = (s, a) => ({ url: `report:${s.id}/${a.at}`, title: a.title, desc: a.dek, kind: 'report', source: s.name, date: a.at, linkedBy: [], src: [s.id], refs: a.refs.length, pick: { at: a.at } });
/** Everything gathered, plus everything Claude answered. */
function everything() {
  if (pool?.from !== store.items) {
    const all = new Map(store.items.map(i => [i.url, i]));
    for (const s of sources) for (const a of [...(answers.answers[s.id] ?? [])].reverse()) {
      if (a.filled) { for (const i of a.items) all.set(i.url, { ...all.get(i.url), ...i, src: i.handle ? [...i.src, `x-${i.handle}`] : i.src }); continue; }
      if (a.sections) { const i = reportItem(s, a); all.set(i.url, i); continue; }
      for (const i of a.items) { const was = all.get(i.url); all.set(i.url, { ...i, ...was, src: [...new Set([...(was?.src ?? []), ...i.src])], pick: { ...i.pick, by: s.type === 'claude-person' ? s.name : undefined } }); }
    }
    // What only an unfollowed source brought goes away with it. Things others linked to stay.
    const here = new Set(sources.map(s => s.id)), stays = i => !i.src?.length || i.src.some(id => here.has(id)) || i.linkedBy?.some(n => n !== i.source);
    pool = { from: store.items, items: [...all.values()].filter(stays) };
  }
  return pool.items;
}
/** When the page's own files last changed, so a page left open knows it is out of date. */
const version = async () => Math.max(...await Promise.all((await readdir(PUBLIC)).map(async f => (await stat(path.join(PUBLIC, f))).mtimeMs)));
const changedAt = () => store.at && Math.max(store.at, store.added ?? 0, answers.at);
/** For each source: how much it gave, when it last had something, and whether it's failing. */
/** Everyone who posts in your X list, as sources of their own. Someone you unfollow is a blocked name. */
function people() {
  const all = new Map();
  for (const s of sources) for (const a of s.type === 'xlist' ? answers.answers[s.id] ?? [] : []) for (const i of a.items)
    if (i.handle && !all.has(i.handle) && !you.blocked.includes(i.source)) all.set(i.handle, { id: `x-${i.handle}`, type: 'xperson', name: i.source, query: `@${i.handle}` });
  return [...all.values()];
}
const known = id => sources.find(s => s.id === id) ?? people().find(s => s.id === id);
function overview() {
  const count = {}, last = {}, newest = {}, pic = {}, votes = {}, first = {}, own = {};
  for (const i of everything()) for (const id of i.src ?? []) {
    count[id] = (count[id] ?? 0) + 1;
    if (!(last[id] > i.date) && !i.undated) last[id] = i.date;
    if (!i.found && !i.undated) { own[id] = (own[id] ?? 0) + 1; first[id] = Math.min(first[id] ?? Infinity, i.date); }
    if (!i.found && !(newest[id]?.date >= i.date)) newest[id] = i;
    if (i.img && !(pic[id]?.date >= i.date)) pic[id] = i;
  }
  for (const v of Object.values(you.votes)) for (const id of v.item?.src ?? []) { votes[id] ??= { liked: 0, of: 0 }; votes[id].of++; if (v.value > 0) votes[id].liked++; }
  // How often it really posts: everything we have, over the time it covers.
  const pace = id => own[id] > 2 ? (own[id] - 1) / Math.max(1, (last[id] - first[id]) / 6048e5) : undefined;
  const brief = i => i && { title: i.title.slice(0, 160), url: i.url, kind: i.kind, date: i.date, undated: i.undated };
  return [...sources, ...people()].map(s => {
    const a = answers.answers[s.id]?.[0];
    return { ...s, ...(s.type.startsWith('claude-') ? {} : { query: undefined }), group: KINDS_OF_SOURCE[s.type]?.group ?? 'People on X', typeName: KINDS_OF_SOURCE[s.type]?.name ?? 'X', count: count[s.id] ?? 0, last: last[s.id],
      newest: brief(newest[s.id]), perWeek: pace(s.id), pic: s.avatar ?? pic[s.id]?.img, votes: votes[s.id],
      error: answers.errors[s.id]?.message ?? store.report[s.id]?.error, ...(a ? { asked: a.at, title: a.title, dek: a.dek, what: a.what } : {}) };
  });
}
/** Unfollow, or change your mind. Unfollowed sources are kept in their own file so they can come back. */
let following = Promise.resolve();
const follow = (id, yes) => following = following.catch(() => {}).then(async () => {
  await look();
  const gone = await load('unfollowed.json', []), from = yes ? gone : sources, s = from.find(s => s.id === id);
  if (!s) { if ((yes ? sources : gone).some(s => s.id === id)) return { ok: true }; throw new Error('That source is gone.'); }
  const left = gone.filter(x => x.id !== id), { unfollowedAt, ...plain } = s;
  // Write the place it is going to first, so a crash in between can't lose it.
  if (!yes) await save('unfollowed.json', [...left, { ...s, unfollowedAt: Date.now() }]);
  await save('sources.json', { sources: yes ? [...sources, plain] : sources.filter(x => x.id !== id) });
  if (yes) await save('unfollowed.json', left);
  await look();
  return { ok: true };
});
let progress = null, fresh = 0, lastSeen = 0;

/** Ask every source, or only the ones just added: asking 700 again for the sake of one is rude and slow. */
async function refresh(asked = sources) {
  if (progress || !asked.length) return;
  progress = { done: 0, total: 0 };
  try {
    const { items, report } = await gather(asked, store.items, { people: Object.fromEntries(Object.entries(answers.answers).map(([id, a]) => [id, a[0]])), onProgress: (done, total) => { progress = { done, total }; } });
    const had = new Set(store.items.map(i => i.url));
    fresh = items.filter(i => !had.has(i.url)).length;
    store = asked === sources ? { at: Date.now(), items, report } : { ...store, added: Date.now(), items, report: { ...store.report, ...report } };
    await save('items.json', store);
  } catch (e) { console.error('Refresh failed:', e); } finally { progress = null; }
}

/** Only things already in your feed can be opened, so a page can't make this fetch just any address. */
const item = url => { const i = everything().find(i => i.url === url) ?? you.saved[url] ?? you.votes[url]?.item ?? you.feel[url]?.item; if (!i) throw new Error('That one is no longer here.'); return i; };
const list = (v, max = 200) => {
  if (!Array.isArray(v)) throw new Error('Expected a list');
  return v.slice(-max).map(x => String(x).trim().slice(0, 2000)).filter(Boolean);
};
const api = {
  'GET /api/status': async () => { lastSeen = Date.now(); return { at: changedAt(), progress, fresh, version: await version() }; },
  'GET /api/state': () => ({ at: changedAt(), you, total: everything().length, sources: overview() }),
  'GET /api/lab': () => lab(everything(), you),
  'POST /api/feed': b => ({ feed: page({ items: everything(), you: { ...you, shown }, sources: [...sources, ...people()] }, { ...b, size: Math.min(Number(b.size) || 12, 100) }) }),
  'POST /api/watch': b => watch({ items: everything(), you: { ...you, shown }, sources }, b),
  'POST /api/summary': async b => {
    const id = String(b.id ?? b.url), about = everything().find(i => i.url === (b.id ? `https://www.youtube.com/watch?v=${id}` : id)) ?? (b.id ? undefined : item(id)), audio = b.id ? null : about.audio;
    if (b.id ? !/^[\w-]{11}$/.test(id) : !/^https?:/.test(audio)) throw new Error('There is nothing to listen to here');
    if (summaries[id]) return summaries[id];
    const key = await readKey(path.join(DATA, 'gemini-key.txt'));
    if (!key) return { off: true };
    if (!asking.has(id)) asking.set(id, (audio ? summarizeAudio(audio, key, fetch, about) : summarize(id, key, fetch, about)).then(async s => { summaries[id] = s; await save('summaries.json', summaries); return s; }).finally(() => asking.delete(id)));
    return asking.get(id);
  },
  'POST /api/shown': async b => {
    for (const u of list(b.urls, 200)) shown[u] = Date.now();
    // Nothing older than a year can be in the feed, so there's no need to remember longer.
    for (const u in shown) if (Date.now() - shown[u] > 366 * 864e5) delete shown[u];
    await save('shown.json', shown);
    return { ok: true };
  },
  'POST /api/source': b => {
    const s = known(b.id);
    if (!s) throw new Error('That source is gone.');
    const { bio, what, places, at } = answers.answers[s.id]?.[0] ?? {};
    return { source: overview().find(x => x.id === s.id), about: KINDS_OF_SOURCE[s.type]?.what ?? `${s.query} on X, from the list you follow`, bio, what, places, at, total: fromSource(everything(), s).length };
  },
  'POST /api/report': b => {
    const s = sources.find(s => s.id === b.id), a = answers.answers[b.id]?.find(a => a.at === Number(b.at));
    if (!s || !a?.sections) throw new Error('That report is gone.');
    const more = everything().filter(i => i.kind === 'report' && i.date !== a.at).sort((x, y) => y.date - x.date).slice(0, 6);
    return { report: a, item: reportItem(s, a), source: s, more };
  },
  'POST /api/read': async b => {
    const i = item(b.url), s = sources.find(s => i.src?.includes(s.id) && ['blog', 'magazine', 'news', 'newsletter', 'forum'].includes(s.type));
    const more = everything().filter(x => x.source === i.source && x.url !== i.url && x.kind !== 'report').sort((x, y) => y.date - x.date).slice(0, 8);
    const known = { item: i, source: sources.find(s => i.src?.includes(s.id))?.id, more };
    // quick: what we already have, to show while the rest loads.
    return b.quick ? { body: [], quick: true, ...known } : { ...await read(i, s?.query), ...known };
  },
  // Most feeds leave out the picture. The page itself usually offers one, so look when a card comes into view.
  'POST /api/peek': async b => {
    const i = item(b.url);
    if (!i.img && !i.looked && i.kind === 'article') {
      i.looked = true;
      const { img, desc } = await peek(i.url).catch(() => ({}));
      if (img) i.img = img;
      if (desc && !i.desc) i.desc = desc;
    }
    return { img: i.img, desc: i.desc };
  },
  'POST /api/follow': b => follow(String(b.id), b.on === true),
  'POST /api/refresh': () => { refresh(sources); return { ok: true }; },
  // The page only ever changes what you do on it. Topics, muted words and the rest are edited in the file.
  'POST /api/you': async b => {
    if ('hidden' in b) you.hidden = list(b.hidden, 20000);
    if ('blocked' in b) you.blocked = list(b.blocked, 2000);
    for (const k of ['votes', 'feel', 'saved', 'current']) if (b[k] && typeof b[k] === 'object') you[k] = b[k];
    await save('you.json', you);
    return { ok: true };
  },
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const CSP = "default-src 'self'; img-src 'self' https:; media-src https:; frame-src https://www.youtube-nocookie.com https://platform.twitter.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const PUBLIC = path.join(ROOT, 'public');

http.createServer(async (req, res) => {
  const json = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  try {
    // Only this computer's own page may talk to us, not some website open in another tab.
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return json(403, { error: 'Wrong host' });
    const { pathname } = new URL(req.url, 'http://localhost');
    const route = api[`${req.method} ${pathname}`];
    if (route) {
      await look();
      let body = {};
      if (req.method === 'POST') {
        const foreign = req.headers.origin && req.headers.origin !== `http://${req.headers.host}`;
        if (!req.headers['content-type']?.startsWith('application/json') || foreign) return json(403, { error: 'Not allowed' });
        const parts = []; let size = 0;
        for await (const c of req) { if ((size += c.length) > 8e6) return json(413, { error: 'Too large' }); parts.push(c); }
        body = JSON.parse(Buffer.concat(parts).toString() || '{}');
      }
      return json(200, await route(body));
    }
    const file = path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname);
    const type = TYPES[path.extname(file)];
    if (req.method !== 'GET' || !file.startsWith(PUBLIC + path.sep) || !type) return json(404, { error: 'Not found' });
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'content-security-policy': CSP, 'referrer-policy': 'strict-origin-when-cross-origin', 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' });
    res.end(data);
  } catch (e) { json(e.code === 'ENOENT' ? 404 : 400, { error: e.message }); }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`My Algo is at http://localhost:${PORT}`);
  const added = () => sources.filter(s => KINDS_OF_SOURCE[s.type]?.get && !store.report[s.id]);
  refresh(Date.now() - store.at > STALE ? sources : added());
  // While the page is open, look for new things once an hour.
  setInterval(async () => { await look().catch(e => console.error(e.message)); if (Date.now() - lastSeen < 3 * 60e3 && Date.now() - store.at > 36e5) refresh(); else refresh(added()); }, 60e3);
});
