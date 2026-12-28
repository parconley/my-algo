// The whole algorithm. Nothing about ranking happens anywhere else.
//
//   gather -> filter -> turn words into numbers -> learn your taste -> score -> arrange
//
// Every function is pure: the same inputs always give the same feed.

const DAY = 864e5;

// ---------------------------------------------------------------- settings

/** Each signal gives an item a number, and your slider says how much that number counts. */
export const SIGNALS = {
  taste:   { name: 'Your taste',     help: 'What interests you. Learned only from Like and Dislike, never from clicks or watch time.' },
  feel:    { name: 'Peace and beauty', help: 'How things leave you. Learned only from Uplifting and Draining.' },
  topics:  { name: 'Your topics',    help: 'The title or summary has one of your interests in it.' },
  claude:  { name: 'Claude’s picks', help: 'Found for you by the daily Claude run.' },
  trusted: { name: 'Trusted links',  help: 'People you follow shared a link to it.' },
  small:   { name: 'Rare posters',   help: 'Favors sources that post seldom over ones that post all day.' },
  fresh:   { name: 'Freshness',      help: 'Newer is higher. Fades by half over the time you set.' },
  crowd:   { name: 'Popularity',     help: 'Views, points or likes, compared with others on the same platform.' },
  heat:    { name: 'Outrage',        help: 'Heated words, all caps and exclamation marks. Below zero pushes these down.' },
};

export const KINDS = { video: 'Videos', podcast: 'Podcasts', article: 'Articles', paper: 'Papers', post: 'Posts', report: 'Reports' };

const base = {
  order: 'score', learner: 'regression',
  weights: { taste: 1.5, feel: 1.5, topics: 1, claude: 0.75, trusted: 0.75, small: 0.5, fresh: 0.75, crowd: 0, heat: -0.75 },
  mix: { video: 3, podcast: 1, article: 3, paper: 2, post: 2, report: 1 },
  halfLife: 7, maxAge: 60, perSource: 2, variety: 0.4, explore: 0.1, shorts: false,
};
const recipe = (id, name, about, over = {}) => ({ ...base, id, name, about, ...over, weights: { ...base.weights, ...over.weights }, mix: { ...base.mix, ...over.mix } });

export const PRESETS = [
  recipe('balanced', 'Balanced', 'A bit of everything, with outrage turned down.'),
  recipe('calm', 'Calm', 'Peace and beauty first, outrage pushed far down, no hurry about what’s new.', { weights: { feel: 2, heat: -2, fresh: 0.5 }, halfLife: 14 }),
  recipe('newest', 'Newest first', 'No algorithm. Everything gathered, in time order.', { order: 'newest' }),
  recipe('small', 'Small voices', 'People who post rarely, however few have noticed.', { weights: { small: 2, crowd: -1, fresh: 0.25 }, perSource: 1, maxAge: 180 }),
  recipe('trusted', 'Friends of friends', 'What the people you follow link to.', { weights: { trusted: 2, taste: 1, fresh: 0.25 }, maxAge: 90 }),
  recipe('papers', 'Paper hunt', 'Mostly research, matched to your topics and taste.', { weights: { topics: 1.5, fresh: 0.5 }, mix: { video: 1, paper: 8, article: 1, post: 0 }, perSource: 4, maxAge: 120 }),
  recipe('engagement', 'Engagement machine', 'Popular and heated first. For comparison, not for daily use.', { weights: { taste: 0.5, feel: 0, topics: 0, claude: 0, trusted: 0, small: 0, fresh: 1, crowd: 2, heat: 1.5 }, halfLife: 2, variety: 0, explore: 0, perSource: 5 }),
];

/** A recipe pasted from someone else: keep known settings only, within their limits. */
export const LIMITS = { halfLife: [0.5, 60], maxAge: [1, 365], perSource: [1, 10], variety: [0, 1], explore: [0, 0.5] };
export function cleanRecipe(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('That is not a recipe');
  const num = (v, [lo, hi], fallback) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
  const r = { ...base, id: String(raw.id ?? 'shared').slice(0, 60), name: String(raw.name ?? 'Shared recipe').slice(0, 60), about: String(raw.about ?? '').slice(0, 200) };
  r.order = raw.order === 'newest' ? 'newest' : 'score';
  if (Object.hasOwn(LEARNERS, raw.learner)) r.learner = raw.learner;
  r.shorts = raw.shorts === true;
  for (const k in LIMITS) r[k] = num(raw[k], LIMITS[k], base[k]);
  r.weights = Object.fromEntries(Object.keys(SIGNALS).map(k => [k, num(raw.weights?.[k], [-2, 2], base.weights[k])]));
  r.mix = Object.fromEntries(Object.keys(KINDS).map(k => [k, num(raw.mix?.[k], [0, 10], base.mix[k])]));
  return r;
}

/** Whose voice is this? Sites like arXiv or GitHub host many people, so they aren't one source. */
export function voiceOf(item) {
  if (item.kind === 'paper') return item.url;
  const u = new URL(item.url), host = u.hostname.replace(/^www\./, '');
  if (host === 'github.com') return host + u.pathname.split('/').slice(0, 2).join('/');
  if (['hn', 'lobsters', 'mastodon'].includes(item.platform)) return host;
  return item.source;
}

// ---------------------------------------------------------------- words into numbers

const STOP = new Set(('a about after all also am an and any are as at back be because been before being but by can could did do does doing down each even every for from get gets getting go going good got had has have he her here him his how i if in into is it its just know let like ll made make makes many may me might more most much my new no not now of off on one only or other our out over own part re really s said same say see she should so some still such t take than that the their them then there these they thing things this those through time to too two under up us use used using ve very via want was way we well were what when where which while who why will with work would year years you your read post https http www com video link links episode subscribe today week').split(' '));

export function words(text) {
  return (text.toLowerCase().replace(/[’']s\b/g, '').match(/[\p{L}][\p{L}\p{N}]{2,}/gu) ?? []).filter(w => !STOP.has(w)).map(stem);
}
const stem = w => w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 4 && w.endsWith('s') && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w;

/**
 * TF-IDF. A word counts for more when it is repeated here and rare elsewhere.
 * Each item becomes a short list of weighted words with total length 1.
 */
export function vectorize(items) {
  const bags = items.map(i => {
    const bag = new Map();
    for (const w of words(i.title)) bag.set(w, (bag.get(w) ?? 0) + 2); // titles count double
    for (const w of words(i.desc ?? '')) bag.set(w, (bag.get(w) ?? 0) + 1);
    return bag;
  });
  const seenIn = new Map();
  for (const bag of bags) for (const w of bag.keys()) seenIn.set(w, (seenIn.get(w) ?? 0) + 1);
  const rarity = w => Math.log((1 + items.length) / (1 + (seenIn.get(w) ?? 0)));
  return bags.map(bag => normalize(new Map([...bag].map(([w, n]) => [w, (1 + Math.log(n)) * rarity(w)]).sort((a, b) => b[1] - a[1]).slice(0, 40))));
}
function normalize(v) {
  let sum = 0; for (const x of v.values()) sum += x * x;
  const len = Math.sqrt(sum) || 1;
  for (const [k, x] of v) v.set(k, x / len);
  return v;
}
/** Cosine similarity: 1 means the same words, 0 means nothing in common. */
export function similarity(a, b) {
  if (a.size > b.size) [a, b] = [b, a];
  let s = 0; for (const [k, x] of a) s += x * (b.get(k) ?? 0);
  return s;
}

// ---------------------------------------------------------------- learning your taste

export const LEARNERS = {
  regression: { name: 'Weigh every word', about: 'Logistic regression. Gives each word and source a weight, then nudges the weights until they agree with your votes.' },
  average:    { name: 'Average of what you like', about: 'Blends everything you liked into one point, and measures how close each item is to it.' },
  neighbors:  { name: 'Closest thing you voted on', about: 'Finds the few votes most like this item and copies them.' },
};

const sigmoid = z => 1 / (1 + Math.exp(-z));

/** A strong vote counts as much as this many plain ones. */
export const STRONG = 3;

/** examples: [{ v: vector, source, y: 1 | 0, weight }] -> function(vector, source) -> { value: -1..1, because: [[word, amount]] } */
export function learn(kind, examples) {
  const liked = examples.filter(e => e.y === 1 && !e.guess), disliked = examples.filter(e => e.y === 0 && !e.guess);
  if (!liked.length && !disliked.length) return null;

  if (kind === 'neighbors') return v => {
    const near = [...liked, ...disliked].map(e => [similarity(v, e.v), e]).filter(([s]) => s > 0.03).sort((a, b) => b[0] - a[0]).slice(0, 3);
    const total = near.reduce((s, [x, e]) => s + x * (e.weight ?? 1), 0);
    const value = total ? near.reduce((s, [x, e]) => s + x * (e.weight ?? 1) * (e.y ? 1 : -1), 0) / total * Math.min(1, near[0][0] * 3) : 0;
    return { value, because: near.map(([s, e]) => [e.title, s * (e.y ? 1 : -1), 'vote']) };
  };

  if (kind === 'average') {
    const mean = new Map();
    for (const [group, sign] of [[liked, 1], [disliked, -1]]) {
      const all = group.reduce((s, e) => s + (e.weight ?? 1), 0);
      for (const e of group) for (const [w, x] of e.v) mean.set(w, (mean.get(w) ?? 0) + sign * x * (e.weight ?? 1) / all);
    }
    return v => explain(v, mean, s => Math.tanh(s * 3));
  }

  // Logistic regression by stochastic gradient descent: guess, compare with your vote, nudge, repeat.
  const w = new Map(); let bias = 0;
  const rate = 0.8, shrink = 0.004;
  for (let pass = 0; pass < 40; pass++) {
    for (const e of examples) {
      let z = bias + (w.get(`from:${e.source}`) ?? 0) * 0.5;
      for (const [k, x] of e.v) z += (w.get(k) ?? 0) * x;
      const step = rate * (e.weight ?? 1) * (e.y - sigmoid(z)); // the whole of "learning" is this line
      bias += step * 0.1;
      const s = `from:${e.source}`;
      w.set(s, (w.get(s) ?? 0) * (1 - shrink) + step * 0.5);
      for (const [k, x] of e.v) w.set(k, (w.get(k) ?? 0) * (1 - shrink) + step * x);
    }
  }
  // Bias left out, so an item the model knows nothing about scores 0.
  const predict = (v, source) => explain(v, w, Math.tanh, [[`from:${source}`, 0.5]]);
  predict.weights = w;
  return predict;
}
function explain(v, weights, squash, extra = []) {
  let sum = 0; const parts = [];
  const add = (k, x) => { const c = x * (weights.get(k) ?? 0); if (c) { sum += c; parts.push([k, c]); } };
  for (const [k, x] of v) add(k, x);
  for (const [k, x] of extra) add(k, x);
  return { value: squash(sum), because: parts.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 4) };
}

/** Your votes, plus a few random unvoted items as weak "probably not" guesses (negative sampling). */
export function trainingSet(data, votes) {
  const examples = [];
  for (const [url, vote] of Object.entries(votes)) {
    const i = data.index.get(url);
    const v = i !== undefined ? data.vectors[i] : normalize(new Map(words(vote.title ?? '').map(w => [w, 1])));
    examples.push({ v, title: vote.title, source: vote.source, y: vote.value > 0 ? 1 : 0, ...(vote.strong ? { weight: STRONG } : {}) });
  }
  const liked = examples.filter(e => e.y).length, disliked = examples.length - liked;
  const rand = seeded('negatives');
  for (let n = Math.max(0, (liked - disliked) * 2), tries = 0; n > 0 && data.items.length && tries < 1000; tries++) {
    const i = Math.floor(rand() * data.items.length);
    if (votes[data.items[i].url]) continue;
    examples.push({ v: data.vectors[i], source: data.items[i].source, y: 0, weight: 0.25, guess: true }); n--;
  }
  return examples;
}

/** Hide one vote, learn from the rest, see if the hidden one is guessed right. Repeat for up to 40 votes. */
export function selfTest(kind, data, votes) {
  const all = trainingSet(data, votes), real = all.filter(e => !e.guess);
  const picked = real.slice(-40);
  let right = 0;
  for (const e of picked) {
    const model = learn(kind, all.filter(x => x !== e));
    if (model && (model(e.v, e.source).value > 0) === (e.y === 1)) right++;
  }
  const likes = picked.filter(e => e.y).length;
  return { right, total: picked.length, alwaysSame: Math.max(likes, picked.length - likes) };
}

// ---------------------------------------------------------------- signals

export const HEATED = new Set('destroys destroyed slams slammed blasts blasted shocking shocked outrage outrageous furious fury rage disgusting insane idiot idiots moron evil traitor traitors exposed humiliated humiliates roasts brutal brutally savage meltdown unhinged disaster catastrophe chaos war lies liar liars corrupt terrifying horrifying hate hates scandal betrayal betrayed explodes erupts rips grills obliterated owned pathetic disgrace stupid panic nightmare'.split(' '));

export function heat(title) {
  const ws = title.match(/[\p{L}']+/gu) ?? [];
  const hits = ws.filter(w => HEATED.has(w.toLowerCase()));
  const shouting = ws.filter(w => w.length > 4 && w === w.toUpperCase()).length;
  return { value: Math.min(1, hits.length * 0.5 + shouting * 0.25 + (title.match(/!/g)?.length ?? 0) * 0.2), hits };
}

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const matcher = phrase => new RegExp(`(?<![\\p{L}\\p{N}])${escape(phrase)}(?:s|es)?(?![\\p{L}\\p{N}])`, 'iu');

/** Work that depends only on the items, done once per refresh. */
export function prepare(items) {
  const byPlatform = {};
  for (const i of items) if (i.pop !== undefined) (byPlatform[i.platform] ??= []).push(i.pop);
  for (const k in byPlatform) byPlatform[k].sort((a, b) => a - b);
  const rank = i => { const l = byPlatform[i.platform]; let lo = 0, hi = l.length; while (lo < hi) { const m = (lo + hi) >> 1; if (l[m] < i.pop) lo = m + 1; else hi = m; } return l.length > 1 ? lo / (l.length - 1) : 0.5; };
  return { items, vectors: vectorize(items), popularity: items.map(i => i.pop === undefined ? 0 : rank(i)), voices: items.map(voiceOf), index: new Map(items.map((i, n) => [i.url, n])) };
}

// ---------------------------------------------------------------- the feed

export function buildFeed(data, r, you, { now = Date.now(), size = 40, seed = new Date(now).toDateString() } = {}) {
  const votes = you.votes ?? {}, feel = you.feel ?? {}, hidden = new Set(you.hidden), blocked = new Set(you.blocked), muted = (you.muted ?? []).map(matcher), topics = (you.topics ?? []).map(t => [t, matcher(t)]);

  // 1. Filter
  const dropped = { old: 0, muted: 0, hidden: 0, shorts: 0, kind: 0 };
  let pool = [];
  data.items.forEach((item, n) => {
    const why = hidden.has(item.url) || votes[item.url]?.value < 0 || feel[item.url]?.value < 0 ? 'hidden' : now - item.date > r.maxAge * DAY ? 'old' : item.short && !r.shorts ? 'shorts'
      : !(r.mix[item.kind] > 0) ? 'kind' : blocked.has(item.source) || muted.some(m => m.test(item.title) || m.test(item.desc ?? '')) ? 'muted' : null;
    if (why) dropped[why]++; else pool.push(n);
  });
  const counts = { gathered: data.items.length, dropped, kept: pool.length };

  if (r.order === 'newest') {
    pool.sort((a, b) => data.items[b].date - data.items[a].date);
    return { feed: pool.slice(0, size).map(n => ({ n, item: data.items[n], score: 0, parts: [] })), counts, model: null };
  }

  // 2. Learn, then score: multiply each signal by its slider and add them up
  // Two learners of the same kind: one for what interests you, one for how things leave you.
  const model = learn(r.learner, trainingSet(data, votes)), mood = learn(r.learner, trainingSet(data, feel));
  const scored = pool.map(n => {
    const item = data.items[n], parts = [];
    const add = (id, value, note) => { if (value && r.weights[id]) parts.push({ id, value, amount: value * r.weights[id], note }); };
    if (model) { const t = model(data.vectors[n], item.source); add('taste', t.value, t.because); }
    if (mood) { const t = mood(data.vectors[n], item.source); add('feel', t.value, t.because); }
    const inTitle = topics.filter(([, m]) => m.test(item.title)), inText = topics.filter(([, m]) => !m.test(item.title) && m.test(item.desc ?? ''));
    add('topics', Math.min(1, inTitle.length + inText.length * 0.5), [...inTitle, ...inText].map(([t]) => t));
    if (item.pick) add('claude', 1, item.pick.why);
    const by = (item.linkedBy ?? []).filter(s => s !== item.source);
    add('trusted', Math.min(1, Math.log2(1 + by.length) / 2), by);
    if (item.perWeek !== undefined) add('small', 1 / (1 + item.perWeek), item.perWeek);
    const age = (now - item.date) / DAY;
    add('fresh', 0.5 ** (age / r.halfLife), age);
    add('crowd', data.popularity[n], item.pop);
    const h = heat(item.title); add('heat', h.value, h.hits);
    return { n, item, parts, score: parts.reduce((s, p) => s + p.amount, 0) };
  }).sort((a, b) => b.score - a.score || (a.item.url < b.item.url ? -1 : 1));

  // 3. Arrange: keep your mix of kinds, avoid repeats, and save some slots for wildcards
  const rand = seeded(seed + r.id), used = new Map(), took = {}, feed = [];
  const lanes = {};
  for (const s of scored) (lanes[s.item.kind] ??= []).push(s);
  const mixTotal = kinds => kinds.reduce((t, k) => t + r.mix[k], 0);
  const free = s => !s.taken && (used.get(data.voices[s.n]) ?? 0) < r.perSource;
  const every = r.explore > 0 ? Math.max(1, Math.round(1 / r.explore)) : Infinity;
  const near = new Map(), votedSources = new Set(Object.values(votes).map(v => v.source));

  while (feed.length < size) {
    const open = Object.keys(lanes).filter(k => lanes[k].some(free));
    if (!open.length) break;
    const total = mixTotal(open);
    // The kind furthest behind its share goes next. Scores of a paper and a video aren't comparable.
    const kind = open.sort((a, b) => r.mix[b] / total * (feed.length + 1) - (took[b] ?? 0) - (r.mix[a] / total * (feed.length + 1) - (took[a] ?? 0)))[0];
    const lane = lanes[kind].filter(free);
    let pick, wildcard = false;
    if ((feed.length + 1) % every === 0) {
      const unknown = lane.filter(s => !s.parts.some(p => p.id === 'topics') && !votedSources.has(s.item.source));
      const from = unknown.length ? unknown : lane;
      pick = from[Math.floor(rand() * from.length)]; wildcard = true;
    } else {
      let best = -Infinity;
      for (const s of lane.slice(0, 120)) {
        const adjusted = s.score - r.variety * 2 * (near.get(s.n) ?? 0);
        if (adjusted > best) { best = adjusted; pick = s; }
      }
    }
    pick.taken = true;
    used.set(data.voices[pick.n], (used.get(data.voices[pick.n]) ?? 0) + 1);
    took[kind] = (took[kind] ?? 0) + 1;
    if (r.variety > 0) for (const k in lanes) for (const s of lanes[k].slice(0, 150)) if (!s.taken) near.set(s.n, Math.max(near.get(s.n) ?? 0, similarity(data.vectors[s.n], data.vectors[pick.n])));
    const { taken, ...out } = pick;
    feed.push({ ...out, wildcard, repeat: r.variety * 2 * (near.get(pick.n) ?? 0) });
  }
  return { feed, counts, model };
}

/** Random numbers that repeat for the same seed, so the feed doesn't reshuffle while you read it. */
function seeded(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}
