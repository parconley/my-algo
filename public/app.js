// The page. It shows things and saves your choices. Ranking lives in algo.js, card designs in cards.js.
import { PRESETS, cleanRecipe, STRONG } from './algo.js';
import { el, icon, plural, age, when, short, scene, hostOf } from './ui.js';
import { drawCard, drawing, formatOf, wayIn, actions, avatar, videoId, preview, prefs } from './cards.js';
import { drawAlgo } from './explore.js';

const $ = s => document.querySelector(s), root = $('#page');
const state = { you: null, sources: [], recipe: PRESETS[0], view: 'home', id: '', query: '', shown: new Set(), at: 0, total: 0 };

async function api(path, body) {
  const ask = () => fetch(`/api/${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  // The app may be restarting. Give it a moment before giving up.
  let res; for (let tries = 0; !res; tries++) try { res = await ask(); } catch {
    if (tries === 20) throw new Error('My Algo isn’t running. Start it again, or ask Claude to.');
    if (tries === 1) toast('One moment, the app is starting up.');
    await new Promise(r => setTimeout(r, 1000));
  }
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}
let saveTimer, unsaved = false, saving = Promise.resolve();
function save() { unsaved = true; clearTimeout(saveTimer); saveTimer = setTimeout(flush, 300); }
/** Ranking happens on the server, so it has to know your latest votes first. */
function flush() {
  if (!unsaved) return saving;
  clearTimeout(saveTimer); unsaved = false;
  const { votes, feel, hidden, blocked, saved } = state.you;
  return saving = saving.then(() => api('you', { votes, feel, hidden, blocked, saved, ...(state.tuned ? { current: state.recipe } : {}) })).catch(e => toast(`Not saved: ${e.message}`));
}
addEventListener('pagehide', () => { if (unsaved) flush(); });

let toastTimer;
function toast(text, extra) {
  clearTimeout(toastTimer);
  $('#toast').replaceChildren(text, ...(extra ? [extra] : []));
  toastTimer = setTimeout(() => $('#toast').replaceChildren(), 6000);
}

// ---------------------------------------------------------------- what the buttons on a card do

const ranked = () => state.view === 'home' && !state.query;
const cardFor = i => [...document.querySelectorAll('#list > .item')].find(c => c.dataset.url === i.url);

/** One click votes, a second makes it strong, a third takes it back. */
function cast(box, i, value) {
  const same = box[i.url]?.value === value, strong = same && !box[i.url].strong, gone = same && !strong, { savedAt, ...item } = i;
  if (gone) delete box[i.url]; else box[i.url] = { value, ...(strong ? { strong } : {}), title: i.title, source: i.source, at: Date.now(), item };
  save(); paint(i.url);
  return gone ? 'gone' : strong ? 'strong' : 'plain';
}

const on = {
  follow: i => { const s = followed(i); return s && followButton(s); },
  play(i) { location.hash = `watch/${videoId(i)}`; },
  read(i) { location.hash = wayIn(i); },
  /** Get the page's own picture and redraw the card with it. */
  async look(i, card) {
    const { img, desc } = await api('peek', { url: i.url }).catch(() => ({}));
    i.looked = true;
    if (!img && (!desc || i.desc) || !card.isConnected || card.classList.contains('folded')) return;
    Object.assign(i, { img, desc: i.desc || desc });
    card.querySelector('.card').replaceChildren(...drawing(i, on).filter(Boolean), actions(i, on)); paint(i.url);
  },
  vote(i, value) {
    const did = cast(state.you.votes, i, value), word = value > 0 ? 'like' : 'dislike', tweet = i.platform === 'x' && i.url.split('/').pop();
    if (did === 'gone') toast(value > 0 ? 'Like removed.' : 'Dislike removed.');
    else if (did === 'strong') toast(`Strong ${word}. It counts as ${STRONG}.`);
    else if (value > 0) toast('Liked. Click again for a strong like.', tweet && el('a', { href: `https://x.com/intent/like?tweet_id=${tweet}`, target: '_blank', rel: 'noopener' }, 'Like it on X too'));
    else { const s = followed(i); toast('Disliked. Click again for a strong dislike.', s && followButton(s, true)); }
    // The card stays where it is. Only what comes after it changes.
    if (ranked()) redeal(value > 0 && did !== 'gone' ? i.url : undefined);
  },
  /** The second question: not "was it interesting?" but "how did it leave you?" */
  feel(i, value) {
    const did = cast(state.you.feel, i, value), word = value > 0 ? 'uplifting' : 'draining';
    toast(did === 'gone' ? 'Taken back.' : did === 'strong' ? `Very ${word}. It counts as ${STRONG}.` : value > 0 ? 'Uplifting. You’ll see more that leaves you like this.' : 'Draining. You’ll see less that leaves you like this.');
    if (ranked()) redeal();
  },
  keep(i) {
    const { saved } = state.you;
    if (saved[i.url]) delete saved[i.url]; else saved[i.url] = { ...i, savedAt: Date.now() };
    save(); paint(i.url); toast(saved[i.url] ? 'Saved. Find it under Sources.' : 'No longer saved.');
  },
  hide(i) {
    state.you.hidden.push(i.url); save();
    const card = cardFor(i);
    if (card) fold(card, 'Hidden.', () => { state.you.hidden = state.you.hidden.filter(u => u !== i.url); save(); }, i);
  },
  async share(i) { await navigator.clipboard.writeText(i.url); toast('Link copied.'); },
};
// ---------------------------------------------------------------- following

const BROAD = ['hackernews', 'lobsters', 'trending', 'huggingface', 'arxiv', 'europepmc', 'github', 'stackexchange', 'xlist'];
/** The person or publication behind an item, if you follow them. */
const followed = i => { const all = state.sources.filter(s => i.src?.includes(s.id) && !s.type.startsWith('claude-') && !BROAD.includes(s.type)); return all.find(s => s.name === i.source) ?? all[0]; };
async function follow(s, yes) {
  // People in your X list aren't sources of their own, so unfollowing one means never showing them.
  if (s.type === 'xperson') { const { you } = state; you.blocked = you.blocked.filter(n => n !== s.name); if (!yes) you.blocked.push(s.name); save(); await flush(); }
  else await api('follow', { id: s.id, on: yes });
  await load(); kept = null;
  const undo = el('button', { onclick: () => follow(s, true).then(() => dispatchEvent(new CustomEvent('followed', { detail: s.id })), e => toast(e.message)) }, 'Undo');
  if (yes) toast(`Following ${s.name} again.`); else toast(`Unfollowed ${s.name}.`, undo);
}
/** One button that goes both ways. */
function followButton(s, named) {
  let yes = true;
  const b = el('button', { className: 'follow', onclick: async () => {
    b.disabled = true;
    try { await follow(s, !yes); yes = !yes; draw(); } catch (e) { toast(e.message); }
    b.disabled = false;
  } });
  const draw = () => { const word = yes ? 'Unfollow' : 'Follow'; b.textContent = named ? `${word} ${s.name}` : word; b.setAttribute('aria-label', `${word} ${s.name}`); b.classList.toggle('off', !yes); b.closest('.tile')?.classList.toggle('gone', !yes); };
  addEventListener('followed', e => { if (e.detail === s.id && b.isConnected) { yes = true; draw(); } });
  draw(); return b;
}

/** Swap a card for one line that says what happened, with a way back. */
function fold(card, text, undo, i) {
  const kids = [...card.childNodes], s = followed(i);
  card.classList.add('folded');
  card.replaceChildren(el('p', {}, text),
    el('button', { onclick: () => { card.replaceChildren(...kids); card.classList.remove('folded'); undo(); } }, 'Undo'),
    s ? followButton(s, true) :
    el('button', { onclick: e => { if (!state.you.blocked.includes(i.source)) state.you.blocked.push(i.source); save(); redeal(); e.target.replaceWith(el('span', {}, `You won’t see ${i.source} again.`)); } }, `Never show ${i.source}`));
}
/** Show what you've said about an item, everywhere it appears. */
function paint(url) {
  const { votes, feel } = state.you;
  for (const card of document.querySelectorAll('.item')) if (card.dataset.url === url) {
    const set = (sel, yes) => { const b = card.querySelector(sel); if (!b) return; if (yes && b.getAttribute('aria-pressed') === 'false') { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); } b.setAttribute('aria-pressed', String(yes)); };
    for (const [sel, box, sign, plain, much] of [['.act.like', votes, 1, 'Like', 'Strong like'], ['.act.no', votes, -1, 'Dislike', 'Strong dislike'], ['.act.up2', feel, 1, 'Uplifting', 'Very uplifting'], ['.act.down2', feel, -1, 'Draining', 'Very draining']]) {
      const b = card.querySelector(sel), mine = box[url]?.value === sign, on = mine && Boolean(box[url].strong); if (!b) continue;
      set(sel, mine);
      const text = on ? much : plain;
      if (on && !b.classList.contains('strong')) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
      b.classList.toggle('strong', on); b.setAttribute('aria-label', text); b.querySelector('span').textContent = text;
    }
    set('.act.save', Boolean(state.you.saved[url]));
  }
}

// ---------------------------------------------------------------- a list of cards that keeps going

let run = 0, busy = false, done = true, lost = 0;
const ask = async extra => { await flush(); return api('feed', { view: state.view, id: state.id, query: state.query, recipe: state.recipe, skip: [...state.shown], size: 12, ...extra }); };
const ghosts = n => Array.from({ length: n }, () => el('div', { className: 'ghost', 'aria-hidden': 'true' }));
const clearGhosts = () => document.querySelectorAll('.ghost').forEach(g => g.remove());
const hasList = () => Boolean($('#list'));
// Once you've passed a card or opened it, For you won't bring it back the next time you load it.
const looked = new Set(); let lookedTimer;
function sendLooked() {
  clearTimeout(lookedTimer);
  const urls = [...looked].slice(0, 200); if (!urls.length) return;
  for (const u of urls) looked.delete(u);
  // keepalive lets it finish while the page closes. If it fails, it goes with the next batch.
  return fetch('/api/shown', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ urls }) })
    .then(r => { if (!r.ok) throw new Error(); }).catch(() => { for (const u of urls) looked.add(u); });
}
function saw(url) { looked.add(url); clearTimeout(lookedTimer); lookedTimer = setTimeout(sendLooked, 300); }
addEventListener('pagehide', sendLooked);
const wait = c => { c.wait = setTimeout(() => {
  if (!c.isConnected) return;
  if (document.hidden) return wait(c); // open in a tab you haven't looked at yet
  // Everything above it went by as well, even if you scrolled fast.
  for (let p = c; p && !p.saw; p = p.previousElementSibling) if (p.dataset.url) { p.saw = true; looking.unobserve(p); saw(p.dataset.url); }
}, 400); };
const looking = new IntersectionObserver(all => {
  for (const { target: c, isIntersecting, intersectionRatio: part, intersectionRect: r } of all) {
    clearTimeout(c.wait);
    if (isIntersecting && (part >= 0.5 || r.height > innerHeight / 2)) wait(c);
  }
}, { threshold: [0, 0.1, 0.25, 0.5] });

function startList(...above) {
  run++; busy = false; done = false; lost = 0; state.shown = new Set();
  root.className = 'column';
  root.replaceChildren(...above.filter(Boolean), el('div', { id: 'list' }), el('p', { id: 'end' }));
  return more();
}
async function more(like) {
  if (busy || done || !hasList()) return;
  const mine = run; busy = true; let failed = false;
  $('#list').append(...ghosts(state.shown.size ? 1 : 3));
  try {
    const { feed } = await ask({ like });
    if (mine !== run) return;
    clearGhosts();
    for (const f of feed) if (!state.shown.has(f.item.url)) { state.shown.add(f.item.url); const c = drawCard(f, on); $('#list').append(c); paint(f.item.url); if (ranked()) looking.observe(c); }
    done = feed.length < 12;
    if (done) $('#end').textContent = !state.at ? 'Getting everything for the first time. This takes about a minute.' : state.shown.size ? (ranked() ? 'That’s everything new.' : 'That’s everything.') : state.query ? 'Nothing matches that.' : 'Nothing here yet.';
  } catch (e) { if (mine === run) { failed = true; clearGhosts(); $('#end').textContent = `Couldn’t load this: ${e.message}`; } }
  finally { if (mine === run) { busy = false; if (!failed) fill(); } }
}
/** Keep loading until there's a good stretch below the screen. */
function fill() { if (!busy && !done && hasList() && $('#end').getBoundingClientRect().top < innerHeight + 1200) more(); }
addEventListener('scroll', fill, { passive: true });
/** After a vote: keep everything you've reached, and pick again for everything below it. */
async function redeal(like) {
  if (!ranked()) return;
  run++; busy = false; done = false; clearGhosts();
  for (const c of [...document.querySelectorAll('#list > .item')]) if (c.getBoundingClientRect().top > innerHeight) { state.shown.delete(c.dataset.url); c.remove(); }
  $('#end').textContent = '';
  await more(like);
}
$('#search').onsubmit = e => { e.preventDefault(); const q = $('#search input').value.trim(); if (q) location.hash = `find/${encodeURIComponent(q)}`; };

// ---------------------------------------------------------------- sources

// What you do with it comes first; where it was published comes second.
const MEDIUMS = {
  watch: { name: 'Watch', groups: ['Watch'], about: 'YouTube channels you follow.' },
  listen: { name: 'Listen', groups: ['Listen'], about: 'Podcasts you follow.' },
  read: { name: 'Read', groups: ['Magazines', 'Journals', 'Newsletters', 'Blogs', 'News'], about: 'Magazines, journals, newsletters, blogs and news.' },
  study: { name: 'Study', groups: ['Study'], about: 'New papers and code on your topics.' },
  forums: { name: 'Forums', groups: ['Forums'], about: 'Communities where people discuss things.' },
  posts: { name: 'Posts', groups: ['People on X', 'Lists and other places'], about: 'Short posts from people and lists you follow.' },
  ask: { name: 'Ask', groups: ['Asked of Claude'], about: 'Questions Claude keeps answering for you.' },
};
const mediumOf = s => Object.keys(MEDIUMS).find(m => MEDIUMS[m].groups.includes(s.group)) ?? 'read';
const EVERY = { day: 'Every morning', week: 'Every week', once: 'Once' };
const FILLED = ['xlist', 'explore'];
const count = s => s.error && !s.count ? 'Not answering' : s.count ? plural(s.count, 'thing') : 'Nothing yet';

const FEW = 12, QUIET = 120 * 864e5;
const isQuiet = s => mediumOf(s) !== 'ask' && !(s.last > Date.now() - QUIET);
function rhythm(n) {
  if (!n) return '';
  const [k, per] = n >= 10 ? [n / 7, 'day'] : n >= 0.8 ? [n, 'week'] : n >= 0.2 ? [n * 4.3, 'month'] : [n * 52, 'year'];
  return `about ${Math.max(1, Math.round(k))} a ${per}`;
}
const facts = s => [s.newest && when(s.newest), rhythm(s.perWeek), s.votes && `you liked ${s.votes.liked} of ${s.votes.of}`].filter(Boolean).join(' · ');

/** One source, drawn the way its medium looks: a face, a cover, a front page, or a headline. */
function tile(s) {
  const look = { Watch: 'face-tile', 'People on X': 'face-tile', Listen: 'cover-tile', Magazines: 'mag-tile', Journals: 'mag-tile' }[s.group] ?? 'line-tile', href = `#source/${s.id}`;
  const art = look !== 'line-tile' && el('a', { className: 'art', href, tabIndex: -1, ariaHidden: 'true' }, el('span', {}, look === 'mag-tile' ? s.name : s.name.replace(/^the /i, '')[0]),
    !s.pic && s.group === 'Magazines' && scene(s.name), s.pic && el('img', { src: s.pic, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: e => e.target.remove() }));
  return el('div', { className: `tile ${look}` }, art, el('div', { className: 'says' },
    el('a', { className: 'name', href }, ['Study', 'Lists and other places', 'Forums'].includes(s.group) && !['trending', 'forum'].includes(s.type) && s.name !== s.typeName ? `${s.typeName}: ${s.name}` : s.name),
    s.newest ? el('a', { className: 'latest', href: wayIn(s.newest) }, s.newest.title) : el('span', { className: 'latest' }, s.error ? 'Not answering right now' : 'Nothing yet'),
    el('span', { className: 'fine' }, facts(s))), followButton(s));
}

let finding = '';
function drawSources(tab) {
  if (!MEDIUMS[tab]) tab = MEDIUMS[prefs.get('medium')] ? prefs.get('medium') : 'watch';
  if (prefs.get('medium') !== tab) { prefs.set('medium', tab); finding = ''; }
  root.className = 'wide';
  const m = MEDIUMS[tab], here = state.sources.filter(s => mediumOf(s) === tab), list = el('div', {});
  // The ones you like most, then whoever posted last.
  const rank = s => (s.votes ? 2 * s.votes.liked - s.votes.of : 0), sorted = l => l.toSorted((a, b) => rank(b) - rank(a) || (b.last ?? 0) - (a.last ?? 0));
  const grid = l => el('div', { className: tab === 'ask' ? 'asks' : `tiles of-${l[0].group.toLowerCase().replaceAll(' ', '-')}` }, l.map(tab === 'ask' ? askTile : tile));
  const shelf = (g, all) => {
    const l = sorted(all), few = l.length > FEW * 1.5 ? l.slice(0, FEW) : l, box = el('div', {}, grid(few));
    return el('section', { className: 'shelf' }, m.groups.length > 1 && el('h2', {}, g), box,
      few.length < l.length && el('button', { className: 'more', onclick: e => { box.replaceChildren(grid(l.toSorted((a, b) => a.name.localeCompare(b.name)))); e.target.remove(); } }, `Show all ${l.length}`));
  };
  const fill = () => {
    const q = finding.trim().toLowerCase();
    if (q) { const hits = here.filter(s => s.name.toLowerCase().includes(q)); return list.replaceChildren(...(hits.length ? m.groups.map(g => hits.filter(s => s.group === g)).filter(l => l.length).map(l => el('section', { className: 'shelf' }, m.groups.length > 1 && el('h2', {}, l[0].group), grid(sorted(l).slice(0, 60)))) : [el('p', {}, `Nothing called “${finding.trim()}” in ${m.name}.`)])); }
    const quiet = here.filter(isQuiet), awake = here.filter(s => !isQuiet(s));
    list.replaceChildren(...m.groups.map(g => [g, awake.filter(s => s.group === g)]).filter(([, l]) => l.length).map(([g, l]) => shelf(g, l)),
      ...(quiet.length ? [el('details', { className: 'quiet' }, el('summary', {}, `Nothing lately (${quiet.length})`), el('div', { className: 'tiles' }, quiet.toSorted((a, b) => a.name.localeCompare(b.name)).map(s => tile({ ...s, group: 'Blogs' }))))] : []));
  };
  const mine = [['saved', 'Saved', Object.keys(state.you.saved).length], ['liked', 'Liked', Object.values(state.you.votes).filter(v => v.value > 0).length], ['uplifting', 'Uplifting', Object.values(state.you.feel).filter(v => v.value > 0).length], ['disliked', 'Disliked', Object.values(state.you.votes).filter(v => v.value < 0).length], ['shown', 'Shown before', '']];
  root.replaceChildren(
    el('header', { className: 'lede sources' }, el('h1', {}, 'Sources'), el('p', {}, 'Everything in For you comes from here. To add something, tell Claude.'),
      el('p', { className: 'fine mine' }, mine.map(([id, name, n]) => el('a', { href: `#${id}` }, `${name} ${n}`)))),
    el('nav', { className: 'mediums', 'aria-label': 'Kinds of source' }, Object.entries(MEDIUMS).map(([id, x]) => el('a', { href: `#sources/${id}`, ...(id === tab ? { 'aria-current': 'page' } : {}) }, x.name, el('span', {}, state.sources.filter(s => mediumOf(s) === id).length)))),
    el('div', { className: 'about-medium' }, el('p', {}, m.about), here.length > FEW * 1.5 && el('input', { type: 'search', placeholder: `Find in ${m.name}`, 'aria-label': `Find in ${m.name}`, value: finding, oninput: e => { finding = e.target.value; fill(); } })),
    list);
  fill();
  root.querySelector('.mediums [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
/** A question for Claude. A report opens straight to the newest one. */
function askTile(s) {
  const report = s.type === 'claude-report', href = report && s.asked ? `#report/${s.id}/${s.asked}` : `#source/${s.id}`;
  return el('a', { className: 'ask', href }, el('div', { className: 'pic' }, s.type === 'claude-person' ? face(s.name) : scene(s.name + (s.asked ?? ''))),
    el('span', { className: 'kicker' }, s.typeName), el('b', {}, s.title ?? s.name), el('p', {}, s.dek ?? s.what ?? (s.type === 'claude-finds' ? 'A dozen things worth your time, chosen for you.' : s.query)),
    el('span', { className: 'fine' }, s.error ? el('span', { className: 'bad' }, `Last try failed: ${s.error}`) : [EVERY[s.every], s.asked && age(s.asked)].filter(Boolean).join(' · ')));
}
const face = name => el('div', { className: 'face' }, scene(name), el('span', {}, name.split(/\s+/).map(w => w[0]).slice(0, 2).join('')));

async function drawSource(id) {
  const mine = ++run;
  root.className = 'column'; root.replaceChildren(...ghosts(2));
  const r = await api('source', { id }), s = r.source;
  if (mine !== run) return;
  const person = s.type === 'claude-person';
  startList(el('header', { className: person ? 'lede person' : 'lede' }, person && face(s.name),
    el('div', {}, el('a', { className: 'kicker', href: `#sources/${mediumOf(s)}` }, s.typeName), el('h1', {}, s.name),
      person ? [r.what && el('p', { className: 'what' }, r.what), r.bio && el('p', {}, r.bio), r.places?.length && el('p', { className: 'places' }, r.places.map(p => el('a', { href: p.url, target: '_blank', rel: 'noopener' }, p.name)))]
        : el('p', {}, s.query || `${r.about}.`),
      el('p', { className: 'fine' }, [count({ ...s, count: r.total }), EVERY[s.every], r.at && `${FILLED.includes(s.type) ? 'read' : 'asked'} ${age(r.at)}`].filter(Boolean).join(' · ')),
      s.error && el('p', { className: 'fine bad' }, `The last try didn’t work: ${s.error}`), followButton(s))));
}

// ---------------------------------------------------------------- reports

async function drawReport(id, at) {
  const mine = ++run; done = true;
  root.className = 'theater'; root.replaceChildren(...ghosts(1));
  const { report: r, item, source, more } = await api('report', { id, at });
  if (mine !== run) return;
  // Turns "text [2]" into text with a link to the second reference. Nothing here is ever treated as HTML.
  const cited = t => t.split(/(\[\d+\])/).map(part => { const n = Number(part.match(/^\[(\d+)\]$/)?.[1]), ref = r.refs[n - 1]; return ref ? el('a', { className: 'cite', href: ref.url, target: '_blank', rel: 'noopener', title: ref.title }, String(n)) : part; });
  const words = r.sections.flatMap(s => s.paragraphs).join(' ').split(/\s+/).length;
  const card = el('div', { className: 'item' }, actions(item, on, { hide: false, share: false })); card.dataset.url = item.url;
  root.replaceChildren(
    el('article', { className: 'report' }, el('div', { className: 'cover' }, scene(source.name + r.at)),
      el('a', { className: 'kicker', href: `#source/${source.id}` }, source.name), el('h1', {}, r.title), el('p', { className: 'dek' }, r.dek),
      el('p', { className: 'fine' }, `Written by Claude, ${new Date(r.at).toLocaleDateString('en', { month: 'long', day: 'numeric', year: 'numeric' })} · ${plural(Math.max(1, Math.round(words / 230)), 'minute')} · ${plural(r.refs.length, 'reference')}`), card,
      ...r.sections.map(s => el('section', {}, s.heading && el('h2', {}, s.heading), s.paragraphs.map(p => el('p', {}, cited(p))))),
      el('section', { className: 'refs' }, el('h2', {}, 'References'), el('ol', {}, r.refs.map(x => el('li', {}, el('a', { href: x.url, target: '_blank', rel: 'noopener' }, x.title), ` ${new URL(x.url).hostname.replace(/^www\./, '')}`))))),
    el('aside', { className: 'next', 'aria-label': 'More reports' }, more.length > 0 && el('h2', {}, 'More reports'), more.map(m => el('a', { className: 'mini', href: `#${m.url.replace(':', '/')}` }, el('span', { className: 'thumb' }, scene(m.source + m.date)), el('span', {}, el('b', {}, m.title), el('span', { className: 'meta' }, m.source), el('span', { className: 'meta' }, age(m.date)))))));
  paint(item.url);
}

// ---------------------------------------------------------------- one thing, opened

const outside = (href, ...kids) => el('a', { href, target: '_blank', rel: 'noopener' }, ...kids);
function drawBlocks(list) {
  const math = t => typeof t === 'string' ? t : (n => { n.append(...t.slice(1).map(math)); return n; })(document.createElementNS('http://www.w3.org/1998/Math/MathML', t[0]));
  const run = r => { let n = r.m ? math(['math', r.m]) : r.s; if (r.c) n = el('code', {}, n); if (r.b) n = el('b', {}, n); if (r.i) n = el('i', {}, n); return r.a ? outside(r.a, n) : n; };
  const TAG = { p: 'p', h: 'h3', quote: 'blockquote', code: 'pre', cap: 'small', li: 'li' }, out = [];
  for (const b of list) {
    if (b.t === 'img') { out.push(el('img', { src: b.src, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: e => e.target.remove() })); continue; }
    const node = el(TAG[b.t], {}, b.runs.map(run));
    if (b.t !== 'li') out.push(node); else if (out.at(-1)?.tagName === 'UL') out.at(-1).append(node); else out.push(el('ul', {}, node));
  }
  return out;
}
const said = c => el('details', { className: 'said', open: true },
  el('summary', {}, el('b', {}, c.by || 'Someone'), ' ', el('span', {}, [c.at && age(c.at), c.pop > 0 && `▲ ${short(c.pop)}`, c.best && 'accepted'].filter(Boolean).join(' · '))),
  el('div', {}, drawBlocks(c.body)), c.kids.map(said));

/** A small line for the side of the page. */
function mini(m, from = true) {
  const id = videoId(m), pic = id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : m.img;
  const a = el('a', { className: 'mini', href: wayIn(m) },
    m.kind === 'report' ? el('span', { className: 'thumb' }, scene(m.source + m.date)) : pic && el('span', { className: 'thumb' }, el('img', { src: pic, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: e => e.target.parentElement.remove() })),
    el('span', {}, el('b', {}, m.title), from && el('span', { className: 'meta' }, m.source), el('span', { className: 'meta' }, when(m))));
  if (id) preview(a.querySelector('.thumb'), id);
  return a;
}

async function drawRead(url) {
  const mine = ++run; done = true;
  root.className = 'theater'; root.replaceChildren(...ghosts(1));
  await flush();
  saw(url);
  // Show the headline at once, and the story when it arrives.
  const full = api('read', { url }), first = await Promise.race([full, api('read', { url, quick: true })]);
  if (mine !== run) return full.catch(() => {});
  const waits = first.quick && !POSTS.includes(formatOf(first.item));
  if (waits) showRead(first, mine);
  const r = await full;
  if (mine === run) showRead(r, mine);
}
const HEARD = { wait: 'Listening to the episode. This takes about a minute the first time, or a few for a long one.', note: 'Written by Google’s Gemini from the recording. It can get things wrong, and times can be off by a minute or so when a show swaps its ads.' };
/** Pressing Play on a card brings the summary too. */
on.listen = (i, sound) => { saw(i.url); inShort({ url: i.url }, { still: () => sound.isConnected, place: b => sound.after(b), jump: at => { sound.currentTime = at; sound.play(); }, ...HEARD }); };
const POSTS = ['x', 'bluesky', 'toot', 'arena', 'podcast'];
function showRead(r, mine) {
  const i = r.item;
  const host = hostOf(i), format = formatOf(i), n = r.talk?.list.length, count = l => l.reduce((t, c) => t + 1 + count(c.kids), 0);
  const isPost = POSTS.includes(format);
  const card = el('article', { className: 'item opened' }, el('div', { className: `card f-${format}` }, drawing(i, on).filter(Boolean),
    r.body.length > 0 && el('div', { className: 'body' }, drawBlocks(r.body)),
    r.quick ? el('p', { className: 'note', role: 'status' }, 'Loading the rest…') : (r.note || r.short && !isPost) && el('p', { className: 'note' }, r.note ?? (r.body.length || i.desc ? `This is all ${host} gives out.` : `${host} doesn’t let other apps show this.`), ' ', outside(r.pdf ?? i.url, r.pdf ? 'Open the PDF' : `Open on ${host}`)),
    actions(i, on, { hide: false })));
  card.dataset.url = i.url;
  // Here the title leads out to the real page.
  for (const a of card.querySelectorAll('a')) if (a.getAttribute('href') === wayIn(i)) Object.assign(a, { href: i.url, target: '_blank', rel: 'noopener' });
  if (r.body.length && !r.abstract) { card.querySelector('.sum')?.remove(); if (r.body.some(b => b.t === 'img')) card.querySelector('.card > .photo')?.remove(); }
  const post = card.querySelector('.xpost');
  if (post && i.thread) {
    // The whole conversation, in order, with this post in its place.
    const all = i.thread.map(t => t.url === i.url ? post : drawing({ ...t, kind: 'post', platform: 'x' }, on)[0]);
    const box = el('div', { className: 'thread' }); post.replaceWith(box); box.append(...all); post.classList.add('here');
    i.thread.forEach((t, n) => { for (const a of all[n].querySelectorAll('a')) Object.assign(a, { href: t.url, target: '_blank', rel: 'noopener' }); });
    for (const p of all) p.load(true);
  } else post?.load();
  // Episodes, and articles that come with a recording.
  const sound = !r.quick && i.audio && el('audio', { controls: true, preload: 'none', src: i.audio }), play = card.querySelector('.listen');
  if (sound) play ? play.replaceWith(sound) : (card.querySelector('.body, .note') ?? card.querySelector('.acts')).before(sound);
  if (sound) inShort({ url: i.url }, { still: () => mine === run && card.isConnected, place: b => sound.after(b),
    jump: at => { sound.currentTime = at; sound.play(); card.scrollIntoView({ block: 'start', behavior: 'smooth' }); },
    ...HEARD });
  root.replaceChildren(
    el('div', {}, card, r.talk && el('section', { className: `talk t-${format}` },
      el('header', {}, el('h2', {}, n ? `${plural(count(r.talk.list), r.talk.called ?? 'comment')} on ${r.talk.where}` : `No replies on ${r.talk.where} yet`), outside(r.talk.talk, icon('reply'), 'Add yours')), r.talk.list.map(said))),
    el('aside', { className: 'next' }, r.more.length > 0 && el('h2', {}, `More from ${i.source}`), r.more.map(m => mini(m, false)), r.source && el('a', { href: `#source/${r.source}` }, 'Everything from this source'), followed(i) && followButton(followed(i), true)));
  paint(i.url);
}

// ---------------------------------------------------------------- videos

const player = { id: null, seen: [], next: [], timer: null };
const auto = () => prefs.get('autoplay', true);
const clock = s => `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${String(Math.floor(s / 60) % 60).padStart(s >= 3600 ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
/** What a video or an episode says, in a few lines. what: { id } or { url }. Pressing a time jumps there. */
async function inShort(what, { still, jump, place, note, wait }) {
  const box = el('section', { className: 'short', 'aria-live': 'polite' });
  // Passing through quickly shouldn't use up the day's free summaries.
  await new Promise(r => setTimeout(r, 2000));
  if (!still()) return;
  const slow = setTimeout(() => { box.replaceChildren(el('h2', {}, 'In short'), el('p', { className: 'fine' }, wait)); place(box); }, 400);
  try {
    const s = await api('summary', what); clearTimeout(slow);
    if (!still() || s.off) return box.remove();
    box.replaceChildren(el('h2', {}, 'In short'), el('p', {}, s.gist),
      s.points.length > 0 && el('ol', {}, s.points.map(p => el('li', {}, p.at !== null && el('button', { title: 'Jump to this part', onclick: () => jump(p.at) }, clock(p.at)), el('span', {}, p.text)))),
      el('p', { className: 'fine' }, note));
    place(box);
  } catch (e) {
    clearTimeout(slow); if (!still()) return;
    box.replaceChildren(el('h2', {}, 'In short'), el('p', { className: 'fine' }, `No summary: ${e.message} `, el('button', { onclick: () => { box.remove(); inShort(what, { still, jump, place, note, wait }); } }, 'Try again'))); place(box);
  }
}
async function drawWatch(id) {
  player.id = id; if (!player.seen.includes(id)) player.seen.push(id);
  saw(`https://www.youtube.com/watch?v=${id}`);
  const frame = el('iframe', { src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowFullscreen: true, title: 'Video', referrerPolicy: 'strict-origin-when-cross-origin' });
  // Asks the player to tell us when the video ends. It ignores this until it's ready, so ask until it answers.
  frame.onload = () => {
    clearInterval(player.asking);
    player.asking = setInterval(() => frame.contentWindow ? frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), 'https://www.youtube-nocookie.com') : clearInterval(player.asking), 500);
  };
  const info = el('div', { className: 'info' }), next = el('aside', { className: 'next', 'aria-label': 'Up next' });
  root.className = 'theater';
  root.replaceChildren(el('div', {}, el('div', { className: 'screen' }, frame), info), next);
  player.frame = frame;
  try {
    await flush();
    const r = await api('watch', { id, recipe: state.recipe, seen: player.seen.map(v => `https://www.youtube.com/watch?v=${v}`) });
    if (player.id !== id || state.view !== 'watch') return;
    const i = r.item; player.next = r.next.filter(videoId);
    frame.title = i.title;
    const card = el('article', { className: 'item' }, el('div', { className: 'card f-youtube' },
      el('h1', {}, i.title),
      el('div', { className: 'channel' }, avatar(i), el('div', {}, el('b', {}, i.source), el('div', { className: 'meta' }, [i.pop !== undefined && `${short(i.pop)} views`, when(i)].filter(Boolean).join(' • '))), followed(i) && followButton(followed(i)), actions(i, on, { hide: false })),
      el('p', { className: 'about' }, i.found && i.desc ? `${i.linkedBy[0]} shared this: “${i.desc}”` : i.desc || '', ' ', el('a', { href: i.url, target: '_blank', rel: 'noopener' }, 'Open on YouTube'))));
    card.dataset.url = i.url;
    info.replaceChildren(card); paint(i.url);
    const above = card.querySelector('.about');
    inShort({ id }, { still: () => player.id === id && state.view === 'watch' && above.isConnected, place: b => above.before(b),
      jump: at => { for (const [func, args] of [['seekTo', [at, true]], ['playVideo', []]]) frame.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), 'https://www.youtube-nocookie.com'); scrollTo({ top: 0, behavior: 'smooth' }); },
      wait: 'Reading the video. This takes 10 to 30 seconds the first time, or a minute for a very long one.', note: 'Written by Google’s Gemini from the video. It can get things wrong.' });
    next.replaceChildren(
      el('div', { className: 'nexthead' }, el('h2', {}, 'Up next'), el('label', {}, 'Autoplay', el('input', { type: 'checkbox', role: 'switch', checked: auto(), onchange: e => prefs.set('autoplay', e.target.checked) }))),
      ...r.next.map(v => mini(v)));
  } catch (e) { info.replaceChildren(el('p', {}, e.message)); }
}
addEventListener('message', e => {
  if (e.origin !== 'https://www.youtube-nocookie.com' || e.source !== player.frame?.contentWindow) return;
  let m; try { m = JSON.parse(e.data); } catch { return; }
  clearInterval(player.asking);
  const now = m.event === 'onStateChange' ? m.info : m.info?.playerState;
  if (now === 0 && state.view === 'watch' && !$('.countdown')) ended();
});
function ended() {
  const v = player.next[0];
  if (!v) return;
  let left = 6;
  const go = () => { clearInterval(player.timer); location.hash = `watch/${videoId(v)}`; };
  const line = el('span', {}, 'Up next'), box = el('div', { className: 'countdown' }, el('img', { src: `https://i.ytimg.com/vi/${videoId(v)}/mqdefault.jpg`, alt: '' }), el('div', {}, line, el('b', {}, v.title), el('span', {}, v.source)),
    el('div', { className: 'row' }, el('button', { onclick: go }, 'Play now'), el('button', { onclick: () => { clearInterval(player.timer); box.remove(); } }, 'Cancel')));
  $('.screen').append(box);
  if (!auto()) return;
  const tick = () => { line.textContent = `Up next in ${left}`; if (left-- <= 0) go(); };
  tick(); player.timer = setInterval(tick, 1000);
}

// ---------------------------------------------------------------- pages, loading

let kept = null, lastScroll = 0; // the page you came from, so Back puts you where you were
addEventListener('scroll', () => { if (hasList()) lastScroll = scrollY; }, { passive: true });
const VIEWS = ['home', 'sources', 'source', 'algo', 'report', 'read', 'watch', 'saved', 'liked', 'uplifting', 'disliked', 'shown', 'find'];

function route() {
  // The app was updated while this page was open: load the new page on your next click.
  if (state.outdated) return flush().then(() => location.reload());
  let [view, id = '', at] = location.hash.slice(1).split('/').map(decodeURIComponent);
  if (!VIEWS.includes(view) || view === 'watch' && !/^[\w-]{11}$/.test(id)) view = 'home';
  const here = `${view}/${id}`;
  if (hasList()) kept = { here: state.here, nodes: [...root.childNodes], shown: state.shown, done, top: lastScroll };
  clearInterval(player.timer); player.frame = null; run++;
  Object.assign(state, { view: view === 'find' ? 'home' : view, id, here, query: view === 'find' ? id : '' });
  $('#search input').value = state.query;
  document.body.dataset.view = view;
  const section = ['sources', 'source', 'saved', 'liked', 'uplifting', 'disliked', 'shown', 'report'].includes(view) ? '#sources' : view === 'algo' ? '#algo' : '#home';
  for (const a of document.querySelectorAll('#top nav a')) a.hash === section ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  if (kept?.here === here && kept.nodes.length > 1 && !state.fresh) {
    root.className = 'column'; root.replaceChildren(...kept.nodes); Object.assign(state, { shown: kept.shown }); done = kept.done; busy = false; clearGhosts();
    scrollTo(0, kept.top); for (const u of state.shown) paint(u); return fill();
  }
  state.fresh = false; scrollTo(0, 0);
  const failed = e => root.replaceChildren(el('p', { className: 'lede' }, e.message));
  if (view === 'sources') return drawSources(id);
  if (view === 'source') return drawSource(id).catch(failed);
  if (view === 'report') return drawReport(id, at).catch(failed);
  if (view === 'read') return drawRead(id).catch(failed);
  if (view === 'watch') return drawWatch(id);
  if (view === 'algo') return algo().catch(failed);
  const title = view === 'find' ? `“${id}”` : { saved: 'Saved', liked: 'Liked', uplifting: 'Uplifting', disliked: 'Disliked', shown: 'Shown before' }[view];
  startList(title && el('header', { className: 'lede' }, el('h1', {}, title)));
}
async function algo() {
  const mine = ++run;
  root.className = 'essay'; root.replaceChildren(...ghosts(2));
  await flush();
  const data = await api('lab');
  if (mine === run) drawAlgo(root, { ...data, you: state.you, recipe: state.recipe, sources: state.sources, change(r) { state.recipe = r; state.tuned = true; state.fresh = true; kept = null; save(); } });
}
$('#logo').onclick = () => { if (state.view === 'home' && !state.query) { kept = null; startList(); scrollTo(0, 0); } };
$('#date').textContent = new Date().toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric' });

async function load() {
  const s = await api('state');
  Object.assign(state, { sources: s.sources, at: s.at, total: s.total });
  if (!state.you) { state.you = s.you; if (s.you.current) state.recipe = cleanRecipe(s.you.current); }
}
/** Once a minute, see whether there is anything new. */
let statusTimer;
async function watchStatus() {
  clearTimeout(statusTimer);
  try {
    const s = await api('status'), first = !state.at;
    if (s.version !== (state.version ??= s.version)) state.outdated = true;
    if (s.at !== state.at) {
      await load();
      if (first) route();
      else if (state.view === 'sources') drawSources(state.id);
      else if (ranked()) toast('There’s something new.', el('button', { onclick: () => { $('#toast').replaceChildren(); $('#logo').onclick(); } }, 'Show me'));
    }
    if (s.progress) statusTimer = setTimeout(watchStatus, 1500);
  } catch (e) { toast(e.message); }
}
setInterval(() => { if (!document.hidden) watchStatus(); }, 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) watchStatus(); });
addEventListener('hashchange', route);

try { await load(); route(); watchStatus(); } catch (e) { root.replaceChildren(el('p', { className: 'lede' }, `Could not load: ${e.message}`)); }
