// Every source has the same shape, whatever platform it is on:
//
//   { id, type, name, query }        plus "every" (day, week, once) for the ones Claude answers
//
// type says who to ask, query says what to ask for. A YouTube channel, an arXiv topic and a question for Claude
// are all the same thing: a standing query that returns items. To support a new platform, add one entry here.
import { get, find } from './get.js';
import { parseFeed, canonical, kindOf, plain, channelFeed } from './parse.js';

const item = (url, title, rest) => { const u = canonical(url); return u && title ? { url: u, title: plain(title), kind: kindOf(u), desc: '', ...rest } : null; };
const safe = v => /^https:/.test(v ?? '') ? v : null;
const rss = async s => parseFeed(await get(s.query), { title: s.name, url: s.query });
const address = async q => { const f = await find(q); return { name: f.title, query: f.url }; };
const asIs = q => ({ name: q, query: q });

const BSKY = 'https://public.api.bsky.app/xrpc/';
const bsky = feed => feed.filter(f => !f.reason && f.post.record.text).map(({ post: p }) => item(
  `https://bsky.app/profile/${p.author.handle}/post/${p.uri.split('/').pop()}`, p.record.text,
  { kind: 'post', handle: p.author.handle, img: p.embed?.images?.[0]?.thumb ?? p.embed?.external?.thumb ?? null, source: p.author.displayName || p.author.handle, date: Date.parse(p.indexedAt), avatar: p.author.avatar, replies: p.replyCount, reposts: p.repostCount, pop: p.likeCount, popOf: 'likes', platform: 'bluesky' }));

/** Some places ask for one request at a time, with a pause between. */
const queue = pause => { let turn = Promise.resolve(); return job => { const mine = turn.then(job); turn = mine.catch(() => {}).then(() => new Promise(r => setTimeout(r, pause))); return mine; }; };
const politely = queue(3000), crossref = queue(1000);

const EPISODES = 60;
/** Some shows send their whole history every time. Stop once the newest 60 are in, unless the feed runs oldest first. */
export function hasNewest(xml) {
  const ends = [...xml.matchAll(/<\/item>/gi)];
  if (ends.length <= EPISODES) return false;
  const dates = [...xml.matchAll(/<pubDate>([^<]+)/gi)].map(m => Date.parse(m[1])).filter(Boolean);
  return dates.length > EPISODES && dates.at(-1) < dates[0];
}

/** group: the shelf it sits on. feed: it's one voice posting over time, so how often it posts means something. */
export const TYPES = {
  'claude-finds':  { group: 'Asked of Claude', name: 'Finds', what: 'A dozen things worth your time, each with a reason' },
  'claude-report': { group: 'Asked of Claude', name: 'Report', what: 'One question, researched and written up' },
  'claude-person': { group: 'Asked of Claude', name: 'Person', what: 'Everything from and about one person' },

  youtube:    { group: 'Watch', name: 'YouTube', what: 'A channel', feed: true, get: rss, add: address },
  letterboxd: { group: 'Watch', name: 'Letterboxd', what: 'One person’s film diary', feed: true, get: rss, add: q => ({ name: q, query: `https://letterboxd.com/${encodeURIComponent(q)}/rss/` }) },

  podcast: { group: 'Listen', name: 'Podcast', what: 'A show', feed: true,
    async get(s) {
      const xml = await get(s.query, 'text', {}, hasNewest), cover = safe(xml.match(/<itunes:image\b[^>]*href=["']([^"']+)/i)?.[1]);
      const all = parseFeed(xml, { title: s.name, url: s.query }).filter(i => i.audio).slice(0, EPISODES), times = {};
      for (const i of all) times[i.url] = (times[i.url] ?? 0) + 1;
      // Many shows give every episode the show's own address, so fall back to the recording's.
      return all.map(i => ({ ...i, url: times[i.url] > 1 ? canonical(i.audio) ?? i.url : i.url, kind: 'podcast', platform: undefined, img: i.img ?? cover, html: '' }));
    },
    async add(q) {
      if (/^https?:/.test(q)) return address(q);
      const hit = (await get(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=podcast&limit=1`, 'json')).results[0];
      if (!hit?.feedUrl) throw new Error('No podcast by that name');
      return { name: hit.collectionName, query: hit.feedUrl };
    } },

  newsletter: { group: 'Newsletters', name: 'Newsletter', what: 'Someone’s newsletter', feed: true, get: rss, add: address },
  blog:       { group: 'Blogs', name: 'Blog', what: 'A blog', feed: true, get: rss, add: address },
  magazine:   { group: 'Magazines', name: 'Magazine', what: 'A magazine or journal of essays', feed: true, get: rss, add: address },
  news:       { group: 'News', name: 'News', what: 'A newspaper. Its links aren’t treated as recommendations', feed: true, get: rss, add: address },

  // Publishers tell Crossref about every article, so one free index covers nearly every journal. The query is the journal's ISSN.
  journal: { group: 'Journals', name: 'Journal', what: 'A scholarly journal, by name', feed: true,
    async get(s) {
      if (!/^\d{4}-\d{3}[\dX]$/.test(s.query)) throw new Error('Not a journal number');
      const since = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
      const { message } = await crossref(() => get(`https://api.crossref.org/journals/${s.query}/works?filter=type:journal-article,from-pub-date:${since}&sort=created&order=desc&rows=40&select=DOI,title,author,abstract,created`, 'json'));
      return message.items.filter(p => p.author?.length && p.title?.[0]).map(p => item(`https://doi.org/${p.DOI}`, p.title[0], { kind: 'paper', source: s.name, date: Date.parse(p.created['date-time']),
        authors: p.author.map(a => [a.given, a.family].filter(Boolean).join(' ') || a.name).join(', '), desc: plain(p.abstract).replace(/^abstract[\s:.]*/i, '').slice(0, 400) }));
    },
    async add(q) {
      const all = (await get(`https://api.crossref.org/journals?query=${encodeURIComponent(q)}&rows=50`, 'json')).message.items, same = j => j.title.toLowerCase() === q.toLowerCase();
      const hit = all.filter(same).sort((a, b) => (b.counts?.['current-dois'] ?? 0) - (a.counts?.['current-dois'] ?? 0))[0];
      if (!hit?.ISSN?.[0]) throw new Error(`No journal called exactly that. Close: ${all.slice(0, 5).map(j => j.title).join('; ') || 'none'}`);
      return { name: plain(hit.title), query: hit.ISSN[0] };
    } },

  arxiv: { group: 'Study', name: 'arXiv', what: 'New papers on a topic', add: asIs,
    get: s => politely(async () => parseFeed(await get(`https://export.arxiv.org/api/query?search_query=${encodeURIComponent(`all:"${s.query.replace(/["\\]/g, '')}"`)}&sortBy=submittedDate&sortOrder=descending&max_results=80`), { title: 'arXiv', url: 'https://arxiv.org' })) },
  europepmc: { group: 'Study', name: 'Europe PMC', what: 'New medicine, psychology and biology papers on a topic', add: asIs,
    get: async s => (await get(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(`TITLE:"${s.query.replace(/["\\]/g, '')}" sort_date:y`)}&format=json&pageSize=50&resultType=core`, 'json')).resultList.result.map(p =>
      item(p.doi ? `https://doi.org/${p.doi}` : `https://europepmc.org/article/${p.source}/${p.id}`, p.title, { kind: 'paper', source: p.journalInfo?.journal?.title ?? 'Europe PMC', date: Date.parse(p.firstPublicationDate), authors: p.authorString, desc: plain(p.abstractText).slice(0, 400) })) },
  huggingface: { group: 'Study', name: 'Hugging Face', what: 'AI papers people voted up today', add: asIs,
    get: async () => (await get('https://huggingface.co/api/daily_papers?limit=60', 'json')).map(({ paper: p }) =>
      item(`https://arxiv.org/abs/${p.id}`, p.title, { source: 'Hugging Face papers', date: Date.parse(p.publishedAt), desc: plain(p.summary).slice(0, 400), pop: p.upvotes ?? 0, popOf: 'upvotes', platform: 'hf', authors: (p.authors ?? []).slice(0, 12).map(a => a.name).join(', ') })) },
  github: { group: 'Study', name: 'GitHub', what: 'New projects matching a search', add: asIs,
    get: async s => (await get(`https://api.github.com/search/repositories?q=${encodeURIComponent(`${s.query} created:>${new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10)}`)}&sort=stars&per_page=20`, 'json')).items.map(r =>
      item(r.html_url, r.full_name, { source: 'GitHub', by: r.owner.login, date: Date.parse(r.created_at), desc: r.description ?? '', pop: r.stargazers_count, popOf: 'stars', platform: 'github', lang: r.language })) },

  bluesky: { group: 'Lists and other places', name: 'Bluesky', what: 'One person’s posts', add: q => asIs(q.replace(/^@/, '')),
    get: async s => bsky((await get(`${BSKY}app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(s.query)}&limit=30&filter=posts_no_replies`, 'json')).feed) },
  mastodon: { group: 'Lists and other places', name: 'Mastodon', what: 'One person’s posts', add: asIs,
    async get(s) {
      const [, user, host] = s.query.match(/^@?([\w.]+)@([\w.-]+)$/) ?? [];
      if (!host) throw new Error('Write it as name@server');
      const who = await get(`https://${host}/api/v1/accounts/lookup?acct=${user}`, 'json');
      return (await get(`https://${host}/api/v1/accounts/${who.id}/statuses?exclude_replies=true&exclude_reblogs=true&limit=30`, 'json')).map(p =>
        item(p.url, plain(p.content) || p.card?.title, { kind: 'post', handle: `${user}@${host}`, img: safe(p.media_attachments?.[0]?.preview_url), source: who.display_name || user, date: Date.parse(p.created_at), avatar: safe(who.avatar_static), replies: p.replies_count, reposts: p.reblogs_count, pop: p.favourites_count, popOf: 'favorites', platform: 'toot' }));
    } },
  // X turns programs away, so there is no get(). Claude reads the list in your own browser and hands the result to "fill".
  xlist: { group: 'Lists and other places', name: 'X list', what: 'A list on X, read in your own browser', add: asIs, shape: r => item(`https://x.com/${r.handle}/status/${r.id}`, r.text || 'A post', { kind: 'post', platform: 'x', handle: r.handle, source: r.name || r.handle, date: Date.parse(r.at), pop: r.likes ?? 0, popOf: 'likes', replies: r.replies, reposts: r.reposts, named: Boolean(r.text), ...(r.thread?.length > 1 && { thread: r.thread.filter(t => /^\d+$/.test(t.id) && /^\w+$/.test(t.handle)).slice(0, 40).map(t => ({ url: `https://x.com/${t.handle}/status/${t.id}`, title: plain(t.text ?? ''), handle: t.handle, source: plain(t.name || t.handle), date: Date.parse(t.at) })) }) }) },
  // The page is drawn in the browser only, so this is read there too.
  explore: { group: 'Lists and other places', name: 'Claude Explore', what: 'Things people made with Claude, read in your own browser', add: q => ({ name: 'Claude Explore', query: q }), shape: r => /^\w+$/.test(r.id) ? item(`https://claude.ai/artifact/${r.id}`, r.title, { kind: 'article', platform: 'claude', source: 'Claude Explore', by: plain(r.by ?? ''), desc: plain(r.desc ?? ''), img: safe(r.img), date: Date.parse(r.at), named: true }) : null },
  forum: { group: 'Forums', name: 'Forum', what: 'Any forum with a feed, like LessWrong', feed: true, get: rss, add: address },
  stackexchange: { group: 'Forums', name: 'Stack Exchange', what: 'Questions people are answering', add: asIs,
    get: async s => (await get(`https://api.stackexchange.com/2.3/questions?order=desc&sort=hot&pagesize=25&site=${encodeURIComponent(s.query)}`, 'json')).items.map(q =>
      item(q.link, q.title, { kind: 'post', source: s.name, by: plain(q.owner?.display_name), date: q.creation_date * 1000, pop: q.score, popOf: 'votes', replies: q.answer_count, tags: q.tags, platform: 'stack' })) },
  arena: { group: 'Lists and other places', name: 'Are.na', what: 'A channel of collected images and texts', add: asIs,
    get: async s => (await get(`https://api.are.na/v2/channels/${encodeURIComponent(s.query)}/contents?per=40&sort=position&direction=desc`, 'json')).contents.filter(b => b.base_class === 'Block').map(b =>
      item(`https://www.are.na/block/${b.id}`, b.title || plain(b.content).slice(0, 200), { kind: 'post', source: s.name, by: b.user?.full_name, date: Date.parse(b.connected_at ?? b.created_at), desc: plain(b.description || b.content).slice(0, 300), img: safe(b.image?.display?.url), platform: 'arena' })) },
  hackernews: { group: 'Forums', name: 'Hacker News', what: '“front page”, “top this week”, or stories matching a search', add: asIs,
    get: async s => (await get(`https://hn.algolia.com/api/v1/search?hitsPerPage=60&tags=${s.query === 'front page' ? 'front_page' : s.query === 'top this week' ? `story&numericFilters=points>150,created_at_i>${Math.floor(Date.now() / 1000 - 7 * 86400)}` : `story&numericFilters=points>20,created_at_i>${Math.floor(Date.now() / 1000 - 90 * 86400)}&query=${encodeURIComponent(s.query)}`}`, 'json')).hits.map(h => {
      const talk = `https://news.ycombinator.com/item?id=${h.objectID}`;
      return item(h.url || talk, h.title, { source: 'Hacker News', date: h.created_at_i * 1000, pop: h.points, popOf: 'points', platform: 'hn', talk, by: h.author, replies: h.num_comments });
    }) },
  lobsters: { group: 'Forums', name: 'Lobsters', what: 'What programmers are sharing', add: asIs,
    get: async () => (await get('https://lobste.rs/hottest.json', 'json')).map(h =>
      item(h.url || h.comments_url, h.title, { source: 'Lobsters', date: Date.parse(h.created_at), pop: h.score, popOf: 'points', platform: 'lobsters', talk: h.comments_url, by: h.submitter_user, replies: h.comment_count, tags: h.tags ?? [] })) },
  trending: { group: 'Lists and other places', name: 'Trending', what: 'Links people on Mastodon are passing around', add: asIs,
    get: async () => (await get('https://mastodon.social/api/v1/trends/links?limit=20', 'json')).map(l =>
      item(l.url, l.title, { source: l.provider_name || new URL(l.url).hostname, date: Date.parse(l.published_at) || Date.now(), desc: plain(l.description).slice(0, 400), pop: l.history.reduce((n, d) => n + Number(d.accounts), 0), popOf: 'people sharing', platform: 'mastodon', img: safe(l.image) })) },
};
export const isClaude = s => s.type.startsWith('claude-');

export const slug = t => t.normalize('NFD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 50) || 'source';
export function withId(list, s) {
  const base = `${s.type}-${slug(s.name)}`; let id = base, n = 2;
  while (list.some(x => x.id === id)) id = `${base}-${n++}`;
  return { id, ...s };
}

/** The first version kept a different list per platform. */
export function upgrade(old) {
  if (Array.isArray(old.sources)) return old;
  const list = [], put = s => list.push(withId(list, s));
  put({ type: 'claude-finds', name: 'Daily finds', query: '', every: 'day' });
  for (const f of old.feeds ?? []) put({ type: f.category === 'News' ? 'news' : f.category === 'Magazines' ? 'magazine' : f.url.includes('youtube.com/feeds/') ? 'youtube' : f.url.includes('substack.com') || f.category === 'Substacks' ? 'newsletter' : 'blog', name: f.title, query: f.url });
  for (const t of ['arxiv', 'europepmc', 'bluesky']) for (const q of old[t] ?? []) put({ type: t, name: q, query: q });
  if (old.hackernews) put({ type: 'hackernews', name: 'Front page', query: 'front page' });
  if (old.lobsters) put({ type: 'lobsters', name: 'Hottest', query: 'hottest' });
  if (old.huggingface) put({ type: 'huggingface', name: 'Daily papers', query: 'today' });
  if (old.mastodon) put({ type: 'trending', name: 'Links on Mastodon', query: 'today' });
  return { sources: list };
}

/** What kind of source is this address? Used for the places Claude finds for a person. */
export const typeOf = url => { const h = new URL(url).hostname; return h.endsWith('youtube.com') ? 'youtube' : h.endsWith('substack.com') ? 'newsletter' : 'blog'; };
export { channelFeed };
