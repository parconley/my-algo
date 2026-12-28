import test from 'node:test';
import assert from 'node:assert/strict';
import { interests, links, readJson, report, check, due } from '../src/scout.js';
import { upgrade, withId } from '../src/sources.js';
import { parseFeed } from '../src/parse.js';
import { buildFeed, prepare, PRESETS } from '../public/algo.js';

test('Claude is told what you like, not everything in your data', () => {
  const t = interests({ about: 'I like tide pools', votes: { a: { value: 1, title: 'Good', source: 'S', at: 1 }, b: { value: -1, title: 'Bad', source: 'S', at: 2 } }, blocked: ['Spam'], hidden: ['https://secret.test/x'] },
    [{ id: 'x', type: 'blog', name: 'Blog A', query: 'https://a.test/private-token' }]);
  for (const s of ['tide pools', 'LIKED\n- Good', 'DISLIKED\n- Bad', 'Spam', 'Blog A']) assert.ok(t.includes(s), s);
  assert.ok(!t.includes('secret.test') && !t.includes('private-token'));
});

test('a messy reply is cleaned up', () => {
  const r = readJson('Here you go:\n```json\n{"items":[{"url":"https://youtu.be/abcdefghijk?si=1","title":"<b>T</b>"},{"url":"https://www.youtube.com/watch?v=abcdefghijk","title":"same"},{"url":"javascript:alert(1)","title":"x"},{"url":"https://ok.test/a"}]}\n```');
  assert.deepEqual(links(r.items).map(p => [p.url, p.title]), [['https://www.youtube.com/watch?v=abcdefghijk', 'T']]);
  assert.throws(() => readJson('Sorry, no.'));
});

test('a report keeps only references that open, and renumbers the rest', () => {
  const raw = { title: 'T', dek: 'D', sections: [{ heading: 'H', paragraphs: ['One [1]. Two [2, 3]. Three [9].'] }], refs: [{ n: 1, title: 'dead', url: 'https://a.test/dead' }, { n: 2, title: 'b', url: 'https://a.test/b' }, { n: 3, title: 'c', url: 'https://a.test/c' }] };
  const r = report(raw, new Set(['https://a.test/b', 'https://a.test/c']));
  assert.equal(r.sections[0].paragraphs[0], 'One. Two [1] [2]. Three.');
  assert.deepEqual(r.refs.map(x => [x.n, x.title]), [[1, 'b'], [2, 'c']]);
  assert.throws(() => report({ title: 'T', sections: [] }, new Set()));
});

test('dead links are dropped and titles come from the page', async () => {
  const pages = { 'https://a.test/real': '<meta property="og:title" content="Real &amp; title"><meta content="https://a.test/i.png" property="og:image">' };
  const fetchPage = async u => { if (u.includes('wall')) throw new Error('HTTP 403'); if (!pages[u]) throw new Error('HTTP 404'); return pages[u]; };
  const name = async l => l.map(i => ({ ...i, title: i.url.includes('goodvideo') ? 'Named' : '', named: true }));
  const got = await check(['https://a.test/real', 'https://a.test/gone', 'https://a.test/wall', 'https://www.youtube.com/watch?v=goodvideo11', 'https://www.youtube.com/watch?v=madeupvideo'].map(url => ({ url, title: 'Claimed', summary: 's', why: 'w', date: null })), { fetchPage, name });
  assert.deepEqual(got.map(i => i.title), ['Real & title', 'Claimed', 'Named']);
  assert.equal(got[0].img, 'https://a.test/i.png');
});

test('questions are asked again only when they are due', () => {
  const now = Date.now(), ago = d => ({ at: now - d * 864e5 }), s = every => ({ type: 'claude-report', every });
  assert.deepEqual([due(s('week')), due(s('week'), ago(3)), due(s('week'), ago(7)), due(s('day'), ago(1)), due(s('once'), ago(99)), due({ type: 'blog' })], [true, false, true, true, false, false]);
});

test('old source lists become one list, and ids never repeat', () => {
  const { sources } = upgrade({ feeds: [{ title: 'A', url: 'https://a.test/f', category: 'News' }, { title: 'V', url: 'https://www.youtube.com/feeds/videos.xml?channel_id=1' }], arxiv: ['bees'], hackernews: true });
  assert.deepEqual(sources.map(s => s.type), ['claude-finds', 'news', 'youtube', 'arxiv', 'hackernews']);
  assert.equal(upgrade({ sources }).sources, sources);
  assert.notEqual(withId(sources, { type: 'news', name: 'A' }).id, sources[1].id);
});

test('podcast episodes keep the recording and its length', () => {
  const [e] = parseFeed('<rss><item><title>Ep</title><link>https://p.test/1</link><enclosure url="http://p.test/1.mp3?a=1&amp;b=2" type="audio/mpeg"/><itunes:duration>1:02:30</itunes:duration></item></rss>', { title: 'P', url: 'https://p.test' });
  assert.deepEqual([e.audio, e.minutes], ['https://p.test/1.mp3?a=1&b=2', 63]);
});

test('picks rise in the feed by the weight you give them', () => {
  const now = Date.now(), item = (n, pick) => ({ url: `https://${n}.test/a`, title: n, kind: 'article', source: n, date: now, linkedBy: [], ...(pick ? { pick: { why: 'because' } } : {}) });
  const data = prepare([item('plain'), item('zpicked', true)]), top = w => buildFeed(data, { ...PRESETS[0], explore: 0, weights: { claude: w } }, {}, { now }).feed[0].item.title;
  assert.equal(top(1), 'zpicked'); assert.equal(top(-1), 'plain');
});

test('a long podcast feed is cut only when the newest episodes come first', async () => {
  const { hasNewest } = await import('../src/sources.js');
  const show = days => days.map(d => `<item><pubDate>${new Date(Date.UTC(2026, 0, d)).toUTCString()}</pubDate></item>`).join('');
  const up = Array.from({ length: 70 }, (_, n) => n + 1);
  assert.equal(hasNewest(show([...up].reverse())), true);
  assert.equal(hasNewest(show(up)), false);
  assert.equal(hasNewest(show(up.slice(0, 30).reverse())), false);
});

test('an episode with no page of its own is known by its recording', () => {
  const [i] = parseFeed('<rss><item><title>One</title><guid isPermaLink="false">gid://x/1</guid><enclosure url="https://a.test/1.mp3" type="audio/mpeg"/></item></rss>', { title: 'Show', url: 'https://a.test/feed' });
  assert.equal(i.url, 'https://a.test/1.mp3');
});
