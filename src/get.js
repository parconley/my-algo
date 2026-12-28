// Fetching, with limits. Everything here is public and needs no login or key.
import { plain, channelFeed } from './parse.js';

const MAX_BYTES = 3e7;

/** enough(text so far) may say when to stop reading a long feed. */
export async function get(url, as = 'text', headers = {}, enough) {
  const res = await fetch(url, { headers: { 'user-agent': 'my-algo/0.1 (personal feed reader)', ...headers }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) { await res.body?.cancel(); throw new Error(`HTTP ${res.status}`); }
  const chunks = []; let size = 0, checked = 0;
  for await (const c of res.body) { if ((size += c.length) > MAX_BYTES) throw new Error('too large'); chunks.push(c);
    if (enough && size - checked > 5e5) { checked = size; if (enough(new TextDecoder().decode(Buffer.concat(chunks)))) break; }
  }
  const text = new TextDecoder().decode(Buffer.concat(chunks));
  return as === 'json' ? JSON.parse(text) : text;
}

/** Accepts a feed address, any page that advertises a feed, or a YouTube channel address. */
export async function find(input) {
  const url = new URL(/^https?:/i.test(input) ? input : `https://${input}`);
  if (/(^|\.)youtube\.com$/.test(url.hostname) && !url.pathname.startsWith('/feeds/')) {
    const id = url.pathname.match(/^\/channel\/(UC[\w-]{22})/)?.[1] ?? (await get(url.href)).match(/"externalId":"(UC[\w-]{22})"/)?.[1];
    if (!id) throw new Error('Could not find a channel at that address');
    url.href = channelFeed(id);
  }
  let text = await get(url.href), at = url.href;
  if (!/<(rss|feed|rdf:RDF)\b/i.test(text.slice(0, 3000))) {
    const l = [...text.matchAll(/<link\b[^>]*>/gi)].map(m => m[0]).find(l => /application\/(rss|atom)\+xml/i.test(l));
    const href = l?.match(/href=["']([^"']+)/i)?.[1];
    if (!href) throw new Error('No feed found at that address');
    at = new URL(plain(href), url).href; text = await get(at);
  }
  const title = plain(text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<!\[CDATA\[|\]\]>/g, '')) || url.hostname;
  return { title, url: at };
}
