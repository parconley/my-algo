// Turning feeds, OPML and CSV files into plain items. No network in here.

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…', eacute: 'é' };

export function decode(s = '') {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? all;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}

export function plain(html = '') {
  return decode(html
    .replace(/<(script|style|figcaption)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(p|br|div|li|h\d|tr|blockquote)\b[^>]*>/gi, ' ')
    .replace(/<\/?[a-z!][^>]*>/gi, '')).replace(/\s+/g, ' ').trim();
}

const uncdata = s => s.includes('<![CDATA[') ? s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1') : decode(s);

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? uncdata(m[1]).trim() : '';
}

const attr = (el, name) => decode(el.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'))?.slice(2).find(x => x !== undefined) ?? '');

/** One address per thing, so the same video or paper from two sources becomes one item. */
export function canonical(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.replace(/^(www|m)\./, '').toLowerCase();
  let yt = null;
  if (host === 'youtu.be') yt = u.pathname.slice(1);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') yt = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1];
  if (yt && /^[\w-]{11}$/.test(yt)) return `https://www.youtube.com/watch?v=${yt}`;
  if (host === 'arxiv.org') {
    const id = u.pathname.match(/^\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5})/)?.[1];
    if (id) return `https://arxiv.org/abs/${id}`;
  }
  const tweet = (host === 'twitter.com' || host === 'x.com') && u.pathname.match(/^\/(\w+)\/status\/(\d+)/);
  if (tweet) return `https://x.com/${tweet[1]}/status/${tweet[2]}`;
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$|ref_|mc_|s$|source$|cmpid)/i.test(k)) u.searchParams.delete(k);
  u.hash = '';
  return u.href.replace(/\/$/, '');
}

const PAPER_HOSTS = /(^|\.)(arxiv\.org|biorxiv\.org|medrxiv\.org|doi\.org|pubmed\.ncbi\.nlm\.nih\.gov|ssrn\.com|nber\.org|openreview\.net|aclanthology\.org|psyarxiv\.com|osf\.io)$/;
export const isTweet = url => /^https:\/\/x\.com\/\w+\/status\/\d+$/.test(url);
export function kindOf(url) {
  const u = new URL(url), host = u.hostname.replace(/^www\./, '');
  if (host === 'youtube.com' && u.pathname === '/watch') return 'video';
  if (isTweet(url)) return 'post';
  if (PAPER_HOSTS.test(host) && u.pathname.length > 1) return 'paper';
  return 'article';
}

/** The post's own picture, skipping tracking pixels and icons. */
function pictureOf(e, html, base) {
  const el = e.match(/<media:(?:content|thumbnail)\b[^>]*>/gi)?.find(t => !/medium=["'](video|audio)/i.test(t) && !/type=["'](video|audio)/i.test(t) && !/\.(mp4|mp3|swf)|youtube\.com\/v\//i.test(t))
    ?? e.match(/<enclosure\b[^>]*type=["']image[^>]*>/i)?.[0]
    ?? html.match(/<img\b[^>]*>/gi)?.find(t => !/\b(width|height)=["']?[0-9]{1,2}["'\s>]/i.test(t) && !/pixel|badge|emoji|avatar|gravatar|feedburner|\.svg/i.test(t));
  if (!el) return null;
  try { const u = new URL(attr(el, 'url') || attr(el, 'src'), base); return u.protocol === 'https:' && u.href.length < 1000 ? u.href : null; } catch { return null; }
}

/** Podcasts: the recording, its length and its own picture. */
function audioOf(e) {
  const sound = e.match(/<enclosure\b[^>]*type=["']audio[^>]*>/i)?.[0], audio = sound && attr(sound, 'url').replace(/^http:/, 'https:');
  if (!audio?.startsWith('https:')) return {};
  const parts = tag(e, 'itunes:duration').split(':').map(Number), secs = parts.reduce((t, n) => t * 60 + n, 0);
  const img = e.match(/<itunes:image\b[^>]*href=["'](https:[^"']+)/i)?.[1];
  return { audio, ...(secs > 60 ? { minutes: Math.round(secs / 60) } : {}), ...(img ? { img: decode(img) } : {}) };
}

export function parseFeed(xml, feed) {
  const items = [];
  for (const m of xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)) {
    const e = m[2];
    const links = [...e.matchAll(/<link\b[^>]*>/gi)].map(l => l[0]).filter(l => /href=/i.test(l));
    const alt = links.find(l => /rel=["']alternate/i.test(l)) ?? links.find(l => !/rel=/i.test(l));
    const full = u => { try { return u && new URL(u, feed.url).href; } catch { return null; } };
    // Some podcast episodes have no page of their own, only a recording.
    const raw = [alt && attr(alt, 'href'), tag(e, 'link'), tag(e, 'guid'), attr(e.match(/<enclosure\b[^>]*>/i)?.[0] ?? '', 'url')].map(full).find(u => u && canonical(u));
    if (!raw) continue;
    const url = canonical(raw), title = plain(tag(e, 'title'));
    if (!url || !title) continue;
    const html = tag(e, 'content:encoded') || tag(e, 'content') || tag(e, 'description') || tag(e, 'summary') || tag(e, 'media:description');
    const t = Date.parse(tag(e, 'published') || tag(e, 'pubDate') || tag(e, 'dc:date') || tag(e, 'updated'));
    const views = e.match(/<media:statistics\b[^>]*views="(\d+)"/i)?.[1];
    items.push({
      url, title, html, desc: plain(tag(e, 'description') || tag(e, 'summary') || html).slice(0, 400),
      kind: kindOf(url), source: feed.title, date: Number.isFinite(t) ? t : null, img: pictureOf(e, html, url),
      ...(views ? { pop: Number(views), popOf: 'views', platform: 'youtube', likes: Number(e.match(/<media:starRating\b[^>]*count="(\d+)"/i)?.[1] ?? 0) } : {}),
      ...(/(^|\.)substack\.com$/.test(new URL(url).hostname) || html.includes('substackcdn.com') ? { platform: 'substack' } : {}),
      authors: [...e.matchAll(/<(?:name|dc:creator)>([\s\S]*?)<\/(?:name|dc:creator)>/gi)].map(a => plain(uncdata(a[1]))).filter(a => a && a !== feed.title).slice(0, 12).join(', '),
      ...(/\/shorts\//.test(raw) ? { short: true } : {}),
      ...audioOf(e),
    });
  }
  return items;
}

// Plumbing and share buttons, not recommendations.
const SKIP_HOST = /(^|\.)(twitter\.com|x\.com|facebook\.com|instagram\.com|linkedin\.com|t\.me|threads\.net|amazon\.[a-z.]+|amzn\.to|patreon\.com|paypal\.com|gravatar\.com|w3\.org|bit\.ly|apple\.com|spotify\.com|tiktok\.com|discord\.gg|discord\.com|substackcdn\.com|feedburner\.com|wp\.com|eventbrite\.com|gofundme\.com|ko-fi\.com|wikipedia\.org)$/;
const SKIP_PATH = /(\.(png|jpe?g|gif|webp|svg|mp3|mp4|zip)$)|\/(subscribe|signup|login|share|privacy|terms|about|contact|donate|join)\b/i;

/** Outgoing links in a post are recommendations by its author. This is the "trusted links" signal. */
export function mineLinks(post) {
  const found = new Map(), from = new URL(post.url).hostname.replace(/^www\./, '');
  for (const m of post.html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const url = canonical(attr(m[1], 'href'));
    if (!url || found.has(url)) continue;
    const u = new URL(url), host = u.hostname.replace(/^www\./, '');
    if (host === from || u.pathname.length < 4 || (SKIP_HOST.test(host) && !isTweet(url)) || SKIP_PATH.test(u.pathname)) continue;
    let title = plain(m[2]);
    // Link text is often mid-sentence ("in lab settings"), so prefer the words in the address unless it reads like a title.
    if (title.split(' ').length < 4 || !/^[\p{Lu}\p{N}"“'‘]/u.test(title) || /^https?:/.test(title)) {
      const slug = safeDecode(u.pathname.split('/').pop()).replace(/\.\w+$/, '').split(/[-_]+/).filter(w => /^[a-z]+$/i.test(w)).join(' ')
        .replace(/ (s|t|re|ll|ve)(?= |$)/g, '’$1').replace(/( (a|an|and|by|for|from|in|is|of|on|or|the|to|with))+$/i, '');
      if (slug.split(' ').length >= 4) title = slug[0].toUpperCase() + slug.slice(1);
      else if (title.split(' ').length < 3 || /^https?:/.test(title)) title = '';
    }
    // The rest of the paragraph around the link stands in for a summary.
    const block = /<\/?(p|li|div|h\d|blockquote|tr)\b[^>]*>/i, end = m.index + m[0].length;
    const before = post.html.slice(Math.max(0, m.index - 300), m.index).replace(/^[^<>]*>/, '').split(new RegExp(block, 'i')).pop();
    const after = post.html.slice(end, end + 300).split(block)[0].replace(/<[^>]*$/, '');
    found.set(url, { url, title: title.slice(0, 200), desc: plain(`${before}${m[0]}${after}`).slice(0, 400), kind: kindOf(url), source: host, date: post.date, found: true, linkedBy: [post.source] });
  }
  return [...found.values()];
}
function safeDecode(s) { try { return decodeURIComponent(s); } catch { return s; } }

export function parseOpml(xml) {
  const feeds = []; let category = 'Imported';
  for (const m of xml.matchAll(/<outline\b[^>]*>/gi)) {
    const url = attr(m[0], 'xmlUrl'), title = attr(m[0], 'title') || attr(m[0], 'text');
    if (!url) category = title || category;
    else if (/^https?:/.test(url)) feeds.push({ title: title || url, url, category });
  }
  return feeds;
}

/** subscriptions.csv from Google Takeout: channel id, channel url, channel title. */
export function parseTakeout(csv) {
  return csv.split(/\r?\n/).map(l => l.match(/^"?(UC[\w-]{22})"?,"?[^,]*"?,(.*)$/)).filter(Boolean)
    .map(m => ({ title: m[2].trim().replace(/^"|"$/g, '').replace(/""/g, '"') || m[1], url: channelFeed(m[1]) }));
}
export const channelFeed = id => `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
