// Opens one thing inside the app: its full text and what people are saying about it.
// Pages are turned into plain blocks of text here, so no website's own code ever runs in yours.
import { get } from './get.js';
import { decode, plain, parseFeed } from './parse.js';

const attr = (s, name) => decode(s.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'))?.slice(1).find(x => x !== undefined) ?? '');
const web = (u, base) => { try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
const isPublic = url => { const { protocol, hostname: h } = new URL(url); return /^https?:$/.test(protocol) && h.includes('.') && !/^[\d.]+$|^\[|\.(local|internal|localhost|test)$/.test(h); };

const DROP = /<(script|style|noscript|svg|nav|footer|aside|form|button|iframe|select|template|dialog)\b[\s\S]*?<\/\1>/gi;
const NOISE = /^\s*(advertisement|sponsored by|sign up|subscribe|thank-you! you|enter your email|share this|read more|follow us|skip to|loading)/i;
const BLOCK = /^(p|div|section|article|header|main|li|ul|ol|blockquote|h[1-6]|pre|tr|table|figure|figcaption|dd|dt|hr)$/;

const MATH = new Set(['math', 'mrow', 'mi', 'mn', 'mo', 'ms', 'mtext', 'mspace', 'msup', 'msub', 'msubsup', 'mfrac', 'msqrt', 'mroot', 'mover', 'munder', 'munderover', 'mmultiscripts', 'mprescripts', 'mtable', 'mtr', 'mtd', 'mstyle', 'mpadded', 'mphantom']);
/** A formula as [tag, ...children], keeping known tags only and no attributes. */
function formula(html) {
  const top = ['mrow'], stack = [top], body = html.replace(/<annotation(-xml)?\b[\s\S]*?<\/annotation(-xml)?>/gi, '');
  for (const [, close, name, rest, text] of body.matchAll(/<(\/?)([a-z]+)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+)/gi)) {
    if (text !== undefined) { const s = decode(text).trim(); if (s) stack.at(-1).push(s); continue; }
    const tag = name.toLowerCase(); if (!MATH.has(tag) || tag === 'math') continue;
    if (close) { if (stack.length > 1) stack.pop(); } else { const n = [tag]; stack.at(-1).push(n); if (!/\/$/.test(rest)) stack.push(n); }
  }
  const said = attr(html.match(/^<math[^>]*>/i)[0], 'alttext') || plain(body);
  return top.length > 1 ? { said, tree: top } : null;
}

/** HTML in, blocks out: { t: p|h|li|quote|code|img|cap, runs: [{ s, a?, b?, i?, c? }] } */
export function blocks(html, base, whole = false) {
  const formulas = [], src = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<math\b[\s\S]*?<\/math>/gi, m => ` <formula n="${formulas.push(formula(m)) - 1}"> `).replace(DROP, ' ');
  const out = []; let runs = [], kind = 'p', href = null, bold = 0, ital = 0, mono = 0, quote = 0, pre = 0;
  const flush = (next = 'p') => {
    if (runs.some(r => r.s.trim())) { if (!pre) { runs[0].s = runs[0].s.trimStart(); runs.at(-1).s = runs.at(-1).s.trimEnd(); } out.push({ t: kind === 'p' && quote ? 'quote' : kind, runs: runs.filter(r => r.s) }); }
    runs = []; kind = next;
  };
  for (const [, close, name, rest, text] of src.matchAll(/<(\/?)([a-z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+|<)/gi)) {
    if (out.length > 900) break;
    if (text !== undefined) {
      let s = decode(text); if (!pre) s = s.replace(/\s+/g, ' ');
      if (!s || (s === ' ' && !runs.length)) continue;
      const r = { s, ...(href && { a: href }), ...(bold > 0 && { b: 1 }), ...(ital > 0 && { i: 1 }), ...(mono > 0 && !pre && { c: 1 }) }, was = runs.at(-1);
      if (was && !was.m && was.a === r.a && was.b === r.b && was.i === r.i && was.c === r.c) was.s += s; else runs.push(r);
      continue;
    }
    const tag = name.toLowerCase(), step = close ? -1 : 1;
    if (tag === 'formula') { const m = formulas[attr(rest, 'n')]; if (m) runs.push({ s: m.said, m: m.tree }); }
    else if (tag === 'a') href = close ? null : web(attr(rest, 'href'), base);
    else if (tag === 'b' || tag === 'strong') bold += step;
    else if (tag === 'i' || tag === 'em') ital += step;
    else if (tag === 'code' || tag === 'tt') mono += step;
    else if (tag === 'br') { if (pre) runs.push({ s: '\n' }); else flush(kind); }
    else if (tag === 'td' || tag === 'th') runs.length && runs.push({ s: '  ' });
    else if (tag === 'img') {
      const url = web(attr(rest, 'src') || attr(rest, 'data-src'), base), small = Number(attr(rest, 'width') || 999) < 80 || Number(attr(rest, 'height') || 999) < 40;
      if (url?.startsWith('https:') && !small && !/pixel|avatar|gravatar|emoji|badge|logo|\.svg/i.test(url)) { flush(kind); if (out.at(-1)?.src !== url) out.push({ t: 'img', src: url }); }
    } else if (BLOCK.test(tag)) {
      flush(close ? 'p' : /^h\d$/.test(tag) ? 'h' : tag === 'li' ? 'li' : tag === 'pre' ? 'code' : tag === 'figcaption' ? 'cap' : kind === 'li' && tag === 'p' ? 'li' : 'p');
      if (tag === 'blockquote') quote = Math.max(0, quote + step);
      if (tag === 'pre') pre = Math.max(0, pre + step);
    }
  }
  flush();
  if (whole) return out;
  // Menus and "related stories" are short and nearly all links.
  return out.filter(b => { if (!b.runs || b.t === 'code') return true; if (len(b) < 140 && NOISE.test(b.runs[0].s)) return false; const all = len(b), linked = b.runs.reduce((n, r) => n + (r.a ? r.s.length : 0), 0); return !(all < 160 && linked > all * 0.7); });
}
const len = b => (b.runs ?? []).reduce((n, r) => n + r.s.length, 0), size = bs => bs.reduce((n, b) => n + len(b), 0);

/** Everything from an opening tag to the tag that closes it. */
function inside(html, at) {
  const name = html.slice(at).match(/^<([a-z][\w-]*)/i)[1], re = new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi'); re.lastIndex = at;
  let depth = 0; for (let m; (m = re.exec(html));) { depth += m[1] ? -1 : 1; if (!depth) return html.slice(at, m.index); }
  return html.slice(at);
}
/** The article without the page around it. */
export function article(html, base) {
  const clean = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, '');
  const spots = [/<(?:div|section|article)\b[^>]*(?:itemprop=["']articleBody|class=["'][^"']*\b(?:available-content|entry-content|post-content|article-body|article-content|post-body|article__body|ltx_page_content|markdown-body)\b)/gi, /<article\b/gi, /<main\b/gi, /<body\b/gi];
  for (const re of spots) {
    const best = [...clean.matchAll(re)].slice(0, 12).map(m => blocks(inside(clean, m.index), base)).sort((a, b) => size(b) - size(a))[0];
    if (best && size(best) > 500) return best;
  }
  return [];
}
const meta = (html, name) => { const m = html.slice(0, 3e5).match(new RegExp(`<meta\\b[^>]*(?:property|name)=["']${name}["'][^>]*>`, 'i'))?.[0]; return m ? attr(m, 'content') : ''; };
/** The picture and one-line summary a page offers to anyone who links to it. */
export const card = (html, base) => { const pic = meta(html, 'og:image') || meta(html, 'twitter:image'), img = pic && web(pic, base); return { img: img?.startsWith('https:') ? img : null, desc: plain(meta(html, 'og:description') || meta(html, 'description')).slice(0, 400) }; };

export async function peek(url) { return isPublic(url) ? card(await get(url), url) : {}; }

// ---------------------------------------------------------------- conversations: { by, at, pop, body: blocks, kids }

const MOST = 150;
function capped(list) { let n = 0; const walk = (l, deep) => l.filter(c => c.body.length || c.kids.length).filter(() => n++ < MOST).map(c => ({ ...c, kids: deep < 6 ? walk(c.kids, deep + 1) : [] })); return walk(list, 0); }
/** Some sites give a flat list where each reply names its parent. */
function nest(flat) { const by = new Map(flat.map(c => [c.id, c])), top = []; for (const c of flat) (by.get(c.parent)?.kids ?? top).push(c); return top; }

/** Hacker News's own service gives one comment at a time, so ask for many at once, level by level, and stop after a few seconds: a story shouldn't wait for its last comment. */
async function hn(id, patience = 4000) {
  const one = n => get(`https://hacker-news.firebaseio.com/v0/item/${n}.json`, 'json'), story = await one(id), end = Date.now() + patience;
  if (!story) throw new Error('That story is gone');
  const top = { ids: story.kids ?? [], kids: [] }; let level = [top], left = MOST;
  for (let deep = 0; deep < 7 && level.length && left > 0 && Date.now() < end; deep++) {
    const want = level.flatMap(p => p.ids.map(n => ({ n, p }))).slice(0, left), next = []; left -= want.length;
    const late = new Promise(r => setTimeout(r, Math.max(0, end - Date.now())).unref());
    const got = want.map(() => null); await Promise.race([Promise.all(want.map(async ({ n }, k) => { got[k] = await one(n).catch(() => null); })), late]);
    [...got].forEach((c, k) => { if (!c || c.dead || c.deleted || !c.text) return; const made = { by: c.by, at: c.time * 1000, body: blocks(c.text, 'https://news.ycombinator.com'), kids: [], ids: c.kids ?? [] }; want[k].p.kids.push(made); next.push(made); });
    level = next;
  }
  const clean = l => l.map(({ ids, kids, ...c }) => ({ ...c, kids: clean(kids) }));
  return { text: story.text, list: clean(top.kids) };
}
/** Blogs run on WordPress publish each post's comments as a feed of their own. */
async function blogTalk(url) {
  const xml = await get(`${url.replace(/\/$/, '')}/feed/`), field = (e, n) => e.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`))?.[1].replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '') ?? '';
  const said = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => m[1]).filter(e => /#comment-/.test(field(e, 'link')));
  return said.length ? { where: new URL(url).hostname.replace(/^www\./, ''), talk: `${url}#comments`, list: said.map(e => ({ by: plain(field(e, 'dc:creator')), at: Date.parse(field(e, 'pubDate')), body: blocks(field(e, 'content:encoded'), url), kids: [] })) } : null;
}
/** Has Hacker News talked about this page? */
async function elsewhere(url) {
  const { hostname, pathname } = new URL(url), key = hostname.replace(/^www\./, '') + pathname.replace(/\/$/, '');
  if (pathname.length < 4) return null;
  const { hits } = await get(`https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=5&restrictSearchableAttributes=url&query=${encodeURIComponent(key)}`, 'json');
  const hit = hits.filter(h => h.url?.includes(key) && h.num_comments > 1).sort((a, b) => b.num_comments - a.num_comments)[0];
  return hit ? { where: 'Hacker News', talk: `https://news.ycombinator.com/item?id=${hit.objectID}`, list: (await hn(hit.objectID)).list } : null;
}

const open = {
  async hn(i) {
    const [said, its] = await Promise.all([hn(i.talk.split('=').pop()).catch(e => ({ why: e.message })), i.url === i.talk ? { body: [] } : story(i.url)]);
    return { ...its, why: its.why ?? said.why, body: [...(said.text ? blocks(said.text, i.url) : []), ...its.body], talk: said.list && { where: 'Hacker News', talk: i.talk, list: said.list } };
  },
  async lobsters(i) {
    const [t, its] = await Promise.all([get(`${i.talk.replace(/\/s\/(\w+).*/, '/s/$1')}.json`, 'json'), i.url === i.talk ? null : story(i.url)]);
    return { ...(its ?? { body: blocks(t.description ?? '', i.url) }), talk: { where: 'Lobsters', talk: i.talk, list: nest(t.comments.map(c => ({ id: c.short_id, parent: c.parent_comment, by: c.commenting_user, at: Date.parse(c.created_at), pop: c.score, body: blocks(c.comment, i.url), kids: [] }))) } };
  },
  async bluesky(i) {
    const [, handle, key] = i.url.match(/profile\/([^/]+)\/post\/(\w+)/), walk = r => ({ by: r.post.author.displayName || r.post.author.handle, at: Date.parse(r.post.indexedAt), pop: r.post.likeCount, body: [{ t: 'p', runs: [{ s: r.post.record.text }] }], kids: (r.replies ?? []).filter(x => x.post).map(walk) });
    const { did } = await get(`https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${handle}`, 'json');
    const { thread } = await get(`https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?depth=6&uri=${encodeURIComponent(`at://${did}/app.bsky.feed.post/${key}`)}`, 'json');
    return { body: [], talk: { where: 'Bluesky', talk: i.url, list: (thread.replies ?? []).filter(x => x.post).map(walk) } };
  },
  async toot(i) {
    const { origin, pathname } = new URL(i.url), id = pathname.split('/').pop(), t = await get(`${origin}/api/v1/statuses/${id}/context`, 'json');
    return { body: [], talk: { where: 'Mastodon', talk: i.url, list: nest(t.descendants.map(c => ({ id: c.id, parent: c.in_reply_to_id === id ? null : c.in_reply_to_id, by: c.account.display_name || c.account.username, at: Date.parse(c.created_at), pop: c.favourites_count, body: blocks(c.content, i.url), kids: [] }))) } };
  },
  async stack(i) {
    const { hostname, pathname } = new URL(i.url), id = pathname.match(/\/(\d+)/)[1], site = hostname.replace(/\.(stackexchange\.)?com$/, ''), base = `https://api.stackexchange.com/2.3/questions/${id}`;
    const [q, a] = await Promise.all([get(`${base}?site=${site}&filter=withbody`, 'json'), get(`${base}/answers?site=${site}&filter=withbody&sort=votes`, 'json')]);
    return { body: blocks(q.items[0]?.body ?? '', i.url), talk: { where: hostname, talk: i.url, called: 'answer', list: a.items.map(c => ({ by: plain(c.owner?.display_name), at: c.creation_date * 1000, pop: c.score, best: c.is_accepted, body: blocks(c.body, i.url), kids: [] })) } };
  },
  async github(i) { return { body: blocks(await get(`https://api.github.com/repos${new URL(i.url).pathname}/readme`, 'text', { accept: 'application/vnd.github.html' }), `${i.url}/raw/HEAD/`) }; },
  async arxiv(i) {
    const id = i.url.split('/').pop();
    // The abstract is already on the card, so the paper starts at its first section.
    const full = await get(`https://arxiv.org/html/${id}`).then(h => article(h, `https://arxiv.org/html/${id}/`)).catch(() => []), start = full.findIndex(b => b.t === 'h' && /introduction|^\s*1\b/i.test(b.runs.map(r => r.s).join('')));
    return { body: full.slice(Math.max(start, 0)), abstract: true, note: full.length ? null : 'arXiv has no web version of this one, only the PDF.', pdf: `https://arxiv.org/pdf/${id}` };
  },
  async doi(i) {
    const doi = i.url.replace('https://doi.org/', ''), r = (await get(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(`DOI:"${doi.replace(/"/g, '')}"`)}&format=json&resultType=core`, 'json')).resultList.result[0];
    return { body: blocks(r?.abstractText ?? '', i.url), abstract: true, note: 'This is the abstract. The full paper is at the journal.' };
  },
  async substack(i) {
    const { origin, pathname } = new URL(i.url), p = await get(`${origin}/api/v1/posts/${pathname.match(/\/p\/([^/]+)/)[1]}`, 'json');
    const walk = c => ({ by: c.name ?? 'Someone', at: Date.parse(c.date), pop: c.reaction_count, body: blocks(`<p>${(c.body ?? '').replace(/</g, '&lt;').replace(/\n+/g, '</p><p>')}</p>`, i.url), kids: (c.children ?? []).map(walk) });
    const said = p.comment_count ? await get(`${origin}/api/v1/post/${p.id}/comments?all_comments=true&sort=best_first`, 'json').catch(() => null) : null;
    return { body: blocks(p.body_html ?? p.truncated_body_text ?? '', i.url), by: p.publishedBylines?.map(b => b.name).join(', '), note: p.audience === 'only_paid' ? 'This post is for paying subscribers, so this may be only the start of it.' : null, talk: { where: 'Substack', talk: `${i.url}/comments`, list: (said?.comments ?? []).map(walk) } };
  },
};
/** A page's text. When there is none, say why, and show the picture and summary it offers instead. */
async function story(url) {
  const host = new URL(url).hostname.replace(/^www\./, '');
  let timer;
  try {
    if (!isPublic(url)) throw new Error('Not a public address');
    const html = await Promise.race([get(url), new Promise((_, no) => { timer = setTimeout(no, 10e3, new Error('slow')); })]), body = article(html, url);
    if (body.length) return { body };
    const { img, desc } = card(html, url);
    return { body: [img && { t: 'img', src: img }, desc && { t: 'p', runs: [{ s: desc }] }].filter(Boolean), note: `${host} only shows the rest in a browser.` };
  } catch (e) { return { body: [], why: e.message, note: /HTTP 4(0[123]|29|51)/.test(e.message) ? `${host} turns apps away.` : /HTTP 4(04|10)/.test(e.message) ? 'This page is gone.' : `${host} isn’t answering right now.` }; }
  finally { clearTimeout(timer); }
}
async function page(url) { if (!isPublic(url)) throw new Error('Not a public address'); return article(await get(url), url); }

function wayTo(i) {
  if (i.platform && open[i.platform]) return open[i.platform];
  const { hostname: h, pathname } = new URL(i.url);
  if (h === 'arxiv.org') return open.arxiv;
  if (h === 'doi.org') return open.doi;
  if (h === 'github.com' && /^\/[^/]+\/[^/]+$/.test(pathname)) return open.github;
  if (/^\/p\/[^/]+$/.test(pathname)) return open.substack;
}
const kept = new Map(); // what you opened lately, so Back is instant
/** feed: the address of the feed this came from. Many blogs put the whole post in it, cleaner than their page. */
export async function read(i, feed) {
  const was = kept.get(i.url); if (was && Date.now() - was.at < 6e5) return was;
  const own = feed && i.kind === 'article' && !/\/p\/[^/]+$/.test(i.url);
  const other = i.platform || i.kind === 'podcast' ? Promise.resolve(null) : (own ? blogTalk(i.url).catch(() => null) : Promise.resolve(null)).then(t => t ?? elsewhere(i.url).catch(() => null));
  let r = null, why = '';
  const way = wayTo(i);
  if (way && isPublic(i.url)) r = await way(i).catch(e => { why = e.message; return null; });
  if (!r && own) {
    const post = await get(feed).then(x => parseFeed(x, { title: '', url: feed }).find(e => e.url === i.url)).catch(() => null), body = post?.html ? blocks(post.html, i.url, true) : [];
    // Some feeds only carry the opening lines, so a short one has to beat the page itself.
    const theirs = size(body) > 700 ? [] : await page(i.url).catch(() => []);
    if (body.length) r = { body: size(theirs) > 2 * size(body) + 300 ? theirs : body };
  }
  if (!r && !['x', 'podcast', 'arena', 'bluesky', 'toot', 'stack', 'claude'].includes(i.kind === 'podcast' ? 'podcast' : i.platform)) r = await story(i.url);
  r ??= { body: [], ...(i.platform === 'claude' && { note: 'Claude only runs these on its own site.' }) };
  why ||= r.why ?? '';
  if (!r.talk?.list.length) r.talk = await other ?? r.talk;
  if (r.talk) r.talk = { ...r.talk, list: capped(r.talk.list) };
  const made = { ...r, at: Date.now(), short: !r.abstract && size(r.body) < 500, why };
  if (!why) { kept.set(i.url, made); if (kept.size > 60) kept.delete(kept.keys().next().value); }
  return made;
}
