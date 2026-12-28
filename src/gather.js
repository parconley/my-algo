// Stage 1: gather. Ask every source, then keep what's new and the links inside it.
import { get } from './get.js';
import { TYPES, isClaude } from './sources.js';
import { parseFeed, mineLinks, isTweet, plain } from './parse.js';

const DAY = 864e5, KEEP_DAYS = 365;

/** people: { sourceId: { channels: [{ type, name, query }] } }, the places Claude found for each person you follow. */
export async function gather(sources, old = [], { people = {}, onProgress = () => {}, now = Date.now() } = {}) {
  const jobs = sources.flatMap(s => s.type === 'claude-person' ? (people[s.id]?.channels ?? []).map(c => ({ ...c, id: s.id, person: s.name }))
    : isClaude(s) || !TYPES[s.type]?.get ? [] : [s]);
  const report = {}, batches = []; let next = 0, done = 0;
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (next < jobs.length) {
      const s = jobs[next++], type = TYPES[s.type];
      const note = r => { const was = report[s.id]; report[s.id] = was ? { count: was.count + r.count, error: was.count + r.count ? undefined : r.error } : r; };
      try {
        const got = (await type.get(s)).filter(Boolean).map(i => ({ ...i, src: [s.id], ...(s.avatar && !i.avatar ? { avatar: s.avatar } : {}) }));
        batches.push({ got, feed: type.feed && s }); note({ count: got.length });
      } catch (e) { note({ count: 0, error: e.name === 'TimeoutError' ? 'timed out' : e.cause?.code ?? e.message }); }
      onProgress(++done, jobs.length);
    }
  }));
  return { items: (await nameLinks(merge(old, batches, now))).filter(i => i.title), report };
}

/** Videos and papers found through links arrive with only the link's text. Look up what they are really called. */
export async function nameLinks(items) {
  const rough = items.filter(i => i.found && !i.named);
  const videos = rough.filter(i => i.kind === 'video').slice(0, 200);
  const tweets = rough.filter(i => isTweet(i.url)).sort((a, b) => b.date - a.date).slice(0, 200);
  const papers = rough.filter(i => i.url.startsWith('https://arxiv.org/abs/')).slice(0, 200);
  const jobs = videos.map(i => async () => {
    try {
      const v = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(i.url)}`, 'json');
      Object.assign(i, { title: v.title, source: v.author_name, named: true });
    } catch (e) { if (/HTTP 4/.test(e.message)) i.title = ''; } // private or deleted
  });
  // X's own embed service gives out the text of any single public post.
  jobs.push(...tweets.map(i => async () => {
    try {
      const t = await get(`https://publish.twitter.com/oembed?omit_script=1&dnt=1&url=${encodeURIComponent(i.url)}`, 'json');
      const text = plain(t.html.match(/<p\b[^>]*>([\s\S]*?)<\/p>/)?.[1]).replace(/\s*(pic\.twitter\.com|https:\/\/t\.co)\/\w+/g, '').trim();
      const date = Date.parse(`${plain(t.html.match(/<a [^>]*>([^<]+)<\/a><\/blockquote>/)?.[1])} UTC`);
      Object.assign(i, { title: text, desc: '', source: t.author_name, handle: t.author_url.split('/').pop(), platform: 'x', named: true, ...(date ? { date, dated: true } : {}) });
    } catch (e) { if (/HTTP 4/.test(e.message)) i.title = ''; }
  }));
  if (papers.length) jobs.push(async () => {
    try {
      const ids = papers.map(i => i.url.split('/').pop());
      const real = new Map(parseFeed(await get(`https://export.arxiv.org/api/query?id_list=${ids.join(',')}&max_results=${ids.length}`), { title: 'arXiv', url: 'https://arxiv.org' }).map(p => [p.url, p]));
      for (const i of papers) { const p = real.get(i.url); if (p) Object.assign(i, { title: p.title, desc: p.desc, authors: p.authors, source: 'arXiv', date: p.date ?? i.date, dated: Boolean(p.date), named: true }); }
    } catch { /* keep the rough title; the next refresh tries again */ }
  });
  await Promise.all(Array.from({ length: 12 }, async () => { while (jobs.length) await jobs.pop()(); }));
  return items.filter(i => !isTweet(i.url) || i.named); // a tweet without its text is nothing to show
}

const DAY_GAP = dates => { const gaps = dates.slice(1).map((d, n) => dates[n] - d).sort((a, b) => a - b); return gaps[gaps.length >> 1]; };

const distinct = names => [...new Map(names.map(n => [n.toLowerCase(), n])).values()];

export function merge(old, batches, now = Date.now()) {
  const all = new Map(old.map(i => [i.url, i]));
  const put = i => {
    const was = all.get(i.url);
    // A feed with no dates would look brand new on day one, so guess "a month ago" and mark it.
    let date = i.date ? Math.min(i.date, now) : was?.date ?? now - 30 * DAY;
    if (was && i.found) date = was.date;
    if (date < now - KEEP_DAYS * DAY) return;
    const base = was && i.found ? was : { ...was, ...i };
    const merged = { ...base, date, title: base.title || i.title || was?.title || '', linkedBy: distinct([...(was?.linkedBy ?? []), ...(i.linkedBy ?? [])]) };
    if (was?.src || i.src) merged.src = distinct([...(was?.src ?? []), ...(i.src ?? [])]);
    // A show's newsletter lists its episodes too. An episode stays an episode.
    if ([was?.kind, i.kind].includes('podcast') && merged.audio) Object.assign(merged, { kind: 'podcast', platform: undefined });
    if (!i.found) delete merged.found;
    if (!i.date && !was) merged.undated = true;
    delete merged.html;
    all.set(i.url, merged);
  };
  for (const { got, feed } of batches) {
    const dates = got.map(i => i.date).filter(Boolean).sort((a, b) => b - a);
    // The typical gap between posts, not the average: one old pinned post shouldn't make a busy feed look quiet.
    const gap = dates.length > 2 ? Math.max(DAY_GAP(dates), 36e5) : 0;
    const perWeek = gap ? Math.round(7 * DAY / gap * 100) / 100 : undefined;
    for (const i of got) {
      put(feed && perWeek !== undefined ? { ...i, perWeek } : i);
      if (feed && feed.type !== 'news' && i.html && i.date > now - 60 * DAY) mineLinks(i).forEach(put);
    }
  }
  // Links whose text says nothing ("here") stay out, unless nameLinks can look up the real title.
  const nameable = i => i.kind === 'video' || isTweet(i.url) || i.url.startsWith('https://arxiv.org/abs/');
  return [...all.values()].filter(i => (i.title || (i.found && nameable(i))) && i.date >= now - KEEP_DAYS * DAY);
}
