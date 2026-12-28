import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare, buildFeed, learn, trainingSet, selfTest, heat, similarity, cleanRecipe, PRESETS } from '../public/algo.js';
import { parseFeed, parseOpml, parseTakeout, canonical, mineLinks, plain } from '../src/parse.js';
import { merge } from '../src/gather.js';

const now = Date.UTC(2026, 0, 10), DAY = 864e5;
const make = (n, o = {}) => ({ url: `https://a.test/${n}`, title: `Item ${n}`, desc: '', kind: 'article', source: `s${n}`, date: now - DAY, linkedBy: [], ...o });
const plainRecipe = { ...PRESETS[0], explore: 0, variety: 0, perSource: 99, weights: { taste: 0, topics: 0, trusted: 0, small: 0, fresh: 0, crowd: 0, heat: 0 } };
const only = (id, w = 1, over = {}) => ({ ...plainRecipe, ...over, weights: { ...plainRecipe.weights, [id]: w } });
const urls = r => r.feed.map(f => f.item.url.split('/').pop());
const none = { votes: {}, hidden: [], topics: [], muted: [] };
const run = (items, r, you = {}, o = {}) => buildFeed(prepare(items), r, { ...none, ...you }, { now, ...o });

test('newest first is purely chronological and ignores votes for ordering', () => {
  const items = [make(1, { date: now - 3 * DAY }), make(2, { date: now - DAY }), make(3, { date: now - 2 * DAY })];
  assert.deepEqual(urls(run(items, PRESETS.find(p => p.id === 'newest'), { votes: { 'https://a.test/1': { value: 1, title: 'x', source: 's1' } } })), ['2', '3', '1']);
});

test('each signal moves items the way its slider says', () => {
  assert.equal(urls(run([make(1), make(2, { title: 'On meditation' })], only('topics'), { topics: ['meditation'] }))[0], '2');
  assert.equal(urls(run([make(1), make(2, { linkedBy: ['x', 'y'] })], only('trusted')))[0], '2');
  assert.equal(urls(run([make(1, { perWeek: 50 }), make(2, { perWeek: 0.1 })], only('small')))[0], '2');
  assert.equal(urls(run([make(1, { date: now - 20 * DAY }), make(2)], only('fresh')))[0], '2');
  const pops = [make(1, { pop: 5, platform: 'hn' }), make(2, { pop: 500, platform: 'hn' })];
  assert.equal(urls(run(pops, only('crowd')))[0], '2');
  assert.equal(urls(run(pops, only('crowd', -1)))[0], '1');
  assert.equal(urls(run([make(1, { title: 'Senator SLAMS shocking lies!' }), make(2)], only('heat', -1)))[0], '2');
});

test('popularity compares within a platform, not across', () => {
  const d = prepare([make(1, { pop: 10, platform: 'hn' }), make(2, { pop: 90, platform: 'hn' }), make(3, { pop: 1e6, platform: 'youtube' }), make(4, { pop: 2e6, platform: 'youtube' })]);
  assert.deepEqual(d.popularity, [0, 1, 0, 1]);
});

test('the score is exactly the sum of its shown parts', () => {
  const r = run([make(1, { title: 'Meditation war!', linkedBy: ['q'], perWeek: 1, pop: 3, platform: 'hn' })], PRESETS[0], { topics: ['meditation'] });
  const f = r.feed[0];
  assert.ok(f.parts.length >= 5);
  assert.ok(Math.abs(f.score - f.parts.reduce((s, p) => s + p.amount, 0)) < 1e-12);
});

test('filters: muted, hidden, disliked, old, shorts, unwanted kinds', () => {
  const items = [make(1), make(2, { title: 'Crypto news' }), make(3), make(4), make(5, { date: now - 400 * DAY }), make(6, { short: true, kind: 'video' }), make(7, { kind: 'post' })];
  const r = run(items, { ...plainRecipe, mix: { ...plainRecipe.mix, post: 0 } }, { muted: ['crypto'], hidden: ['https://a.test/3'], votes: { 'https://a.test/4': { value: -1, title: 'Item 4', source: 's4' } } });
  assert.deepEqual(urls(r), ['1']);
  assert.deepEqual(r.counts.dropped, { old: 1, muted: 1, hidden: 2, shorts: 1, kind: 1 });
});

test('topic matching respects word edges and odd characters', () => {
  const f = (title, t) => run([make(1, { title })], only('topics'), { topics: [t] }).feed[0].score;
  assert.equal(f('The start of it', 'art'), 0);
  assert.equal(f('Learning C++ today', 'c++'), 1);
  assert.equal(f('Swimming pools', 'swimming pool'), 1);
});

const subject = (n, topic, o) => make(n, { title: topic === 'med' ? `Meditation jhana practice ${n}` : `Football league transfer ${n}`, ...o });
for (const learner of ['regression', 'average', 'neighbors']) {
  test(`${learner} learns a preference and generalizes to unseen items`, () => {
    const items = Array.from({ length: 20 }, (_, n) => subject(n, n % 2 ? 'med' : 'foot'));
    const votes = Object.fromEntries([1, 3, 5].map(n => [items[n].url, { value: 1, title: items[n].title, source: items[n].source }]).concat([0, 2, 4].map(n => [items[n].url, { value: -1, title: items[n].title, source: items[n].source }])));
    const r = run(items, only('taste', 1, { learner }), { votes });
    const odd = r.feed.slice(0, 10).map(f => Number(f.item.url.split('/').pop()) % 2);
    assert.ok(odd.every(x => x === 1), JSON.stringify(urls(r)));
    const t = selfTest(learner, prepare(items), votes);
    assert.deepEqual([t.right, t.total, t.alwaysSame], [6, 6, 3]);
  });
}

test('with only likes, random items stand in as weak dislikes; with no votes there is no model', () => {
  const d = prepare(Array.from({ length: 30 }, (_, n) => make(n)));
  const set = trainingSet(d, { 'https://a.test/1': { value: 1, title: 'Item 1', source: 's1' } });
  assert.equal(set.filter(e => e.guess).length, 2);
  assert.equal(learn('regression', trainingSet(d, {})), null);
});

test('mix, source cap, wildcards and repeatability', () => {
  const items = Array.from({ length: 200 }, (_, n) => make(n, { kind: n % 2 ? 'video' : 'article', source: `s${n % 50}` }));
  const r = { ...plainRecipe, mix: { video: 3, paper: 0, article: 1, post: 0 }, perSource: 1, explore: 0.1 };
  const a = run(items, r, {}, { size: 20 }), b = run(items, r, {}, { size: 20 });
  assert.deepEqual(urls(a), urls(b));
  assert.equal(a.feed.filter(f => f.item.kind === 'video').length, 15);
  assert.equal(new Set(a.feed.map(f => f.item.source)).size, 20);
  assert.equal(new Set(urls(a)).size, 20);
  assert.deepEqual(a.feed.map((f, i) => f.wildcard ? i + 1 : 0).filter(Boolean), [10, 20]);
});

test('variety separates near-duplicates', () => {
  const items = [make(1, { title: 'Quantum computer breakthrough claimed', date: now }), make(2, { title: 'Quantum computer breakthrough reported', date: now - 1000 }), make(3, { title: 'Gardening tomatoes indoors', date: now - DAY }), ...Array.from({ length: 6 }, (_, n) => make(n + 10, { title: `Filler${n} alone${n}`, date: now - 50 * DAY }))];
  assert.deepEqual(urls(run(items, only('fresh'))).slice(0, 2), ['1', '2']);
  assert.deepEqual(urls(run(items, only('fresh', 1, { variety: 0.8 }))).slice(0, 2), ['1', '3']);
});

test('shared recipes are cleaned', () => {
  for (const p of PRESETS) assert.deepEqual(cleanRecipe(JSON.parse(JSON.stringify(p))), p);
  const r = cleanRecipe({ name: 'x', weights: { taste: 1e9, evil: 1 }, variety: 'lots', learner: 'constructor', extra: 1 });
  assert.deepEqual([r.weights.taste, 'evil' in r.weights, r.variety, r.learner, 'extra' in r], [2, false, 0.4, 'regression', false]);
});
test('heat', () => { assert.equal(heat('A calm look at soil').value, 0); assert.ok(heat('SHOCKING meltdown!').value > 0.9); });
test('similarity is 1 for itself', () => { const d = prepare([make(1, { title: 'alpha beta' }), make(2, { title: 'gamma' })]); assert.ok(Math.abs(similarity(d.vectors[0], d.vectors[0]) - 1) < 1e-9); });

test('addresses for the same thing collapse; unsafe ones are refused', () => {
  for (const u of ['https://youtu.be/FRxrnyYaNuc?t=3', 'https://m.youtube.com/watch?v=FRxrnyYaNuc&list=x', 'https://www.youtube.com/shorts/FRxrnyYaNuc']) assert.equal(canonical(u), 'https://www.youtube.com/watch?v=FRxrnyYaNuc');
  assert.equal(canonical('http://arxiv.org/pdf/2612.40768v2.pdf'), 'https://arxiv.org/abs/2612.40768');
  assert.equal(canonical('https://b.test/x/?utm_source=q&id=2#top'), 'https://b.test/x/?id=2');
  assert.equal(canonical('javascript:alert(1)'), null);
});

test('parses RSS with CDATA and Atom from YouTube', () => {
  const [a] = parseFeed('<rss><channel><item><title><![CDATA[Tom & Jerry <b>x</b>]]></title><link>https://b.test/p</link><pubDate>Fri, 09 Jan 2026 00:00:00 GMT</pubDate><description>&lt;p&gt;Hi&lt;/p&gt;</description></item></channel></rss>', { title: 'B', url: 'https://b.test/f' });
  assert.deepEqual([a.title, a.url, a.desc, a.date], ['Tom & Jerry x', 'https://b.test/p', 'Hi', Date.UTC(2026, 0, 9)]);
  const [v] = parseFeed('<feed><entry><title>V</title><link rel="alternate" href="https://www.youtube.com/shorts/FRxrnyYaNuc"/><published>2026-01-01T00:00:00Z</published><media:statistics views="42"/></entry></feed>', { title: 'C', url: 'https://www.youtube.com/feeds/x' });
  assert.deepEqual([v.kind, v.pop, v.short], ['video', 42, true]);
});

test('finds a post picture, not a tracking pixel', () => {
  const img = html => parseFeed(`<rss><item><title>T</title><link>https://b.test/p</link><description><![CDATA[${html}]]></description></item></rss>`, { title: 'B', url: 'https://b.test/f' })[0].img;
  assert.equal(img('<img width="1" height="1" src="https://t.test/p.gif"><img src="/a.jpg">'), 'https://b.test/a.jpg');
  assert.equal(img('<img src="http://insecure.test/a.jpg">'), null);
});

test('tweets are found through links, other X pages are not', () => {
  assert.equal(canonical('https://twitter.com/jack/status/20?s=20'), 'https://x.com/jack/status/20');
  const l = mineLinks({ url: 'https://b.test/p', source: 'B', date: now, html: '<a href="https://twitter.com/jack/status/20">x</a><a href="https://x.com/jack">jack on twitter now</a>' });
  assert.deepEqual(l.map(i => [i.url, i.kind]), [['https://x.com/jack/status/20', 'post']]);
});

test('mined links keep context and skip plumbing', () => {
  const l = mineLinks({ url: 'https://b.test/p', source: 'B', date: now, html: '<p>You should read <a href="https://c.test/essay">this lovely long essay</a> soon.</p><a href="https://b.test/q">my own other post</a><a href="https://facebook.com/somebody">a page I liked</a>' });
  assert.equal(l.length, 1);
  assert.deepEqual([l[0].title, l[0].linkedBy, l[0].desc], ['this lovely long essay', ['B'], 'You should read this lovely long essay soon.']);
});

test('titles come from the address when the link text is mid-sentence', () => {
  const title = (href, text) => mineLinks({ url: 'https://b.test/p', source: 'B', date: now, html: `<a href="${href}">${text}</a>` })[0]?.title;
  assert.equal(title('https://c.test/my-take-on-the-author-s-view-of', 'in this post'), 'My take on the author’s view');
  assert.equal(title('https://c.test/some-other-words-entirely', 'The Real Title Of It'), 'The Real Title Of It');
  assert.equal(title('https://c.test/x1234', 'here'), '');
});

test('merge adds up who linked, and a real entry beats a mined one', () => {
  const feed = t => ({ name: t, type: 'blog' });
  const post = (s, n) => ({ url: `https://${s}.test/${n}`, title: `${s} post`, source: s, kind: 'article', date: now - DAY, html: '<a href="https://z.test/essay">a very good essay</a>' });
  const out = merge([], [{ got: [post('b', 1)], feed: feed('b') }, { got: [post('c', 1)], feed: feed('c') }, { got: [{ url: 'https://z.test/essay', title: 'Real title', source: 'Z', kind: 'article', date: now - 2 * DAY }], feed: feed('Z') }], now);
  const z = out.find(i => i.url === 'https://z.test/essay');
  assert.deepEqual([z.title, z.source, z.linkedBy, z.found, 'html' in out[0]], ['Real title', 'Z', ['b', 'c'], undefined, false]);
  const again = merge(out, [{ got: [post('b', 1)], feed: feed('b') }], now).find(i => i.url === z.url);
  assert.deepEqual([again.title, again.linkedBy, again.date], ['Real title', ['b', 'c'], now - 2 * DAY]);
});

test('imports OPML and Takeout', () => {
  assert.deepEqual(parseOpml('<opml><body><outline text="Blogs"><outline text="A &amp; B" type="rss" xmlUrl="https://a.test/f"/></outline></body></opml>'), [{ title: 'A & B', url: 'https://a.test/f', category: 'Blogs' }]);
  assert.deepEqual(parseTakeout('Channel Id,Channel Url,Channel Title\r\nUCYO_jab_esuFRV4b17AJtAw,http://www.youtube.com/channel/UCYO_jab_esuFRV4b17AJtAw,"Maths, fun"\r\n').map(f => f.title), ['Maths, fun']);
  assert.equal(plain('<script>x</script>a &#8217; b'), 'a ’ b');
});

test('a strong vote teaches more than a plain one, whichever way it learns', async () => {
  const { learn, prepare, trainingSet } = await import('../public/algo.js');
  const item = (n, title) => ({ url: `https://a.test/${n}`, title, desc: '', source: `S${n}`, kind: 'article', date: Date.now(), linkedBy: [] });
  const items = [item(1, 'jhana meditation retreat'), item(2, 'meditation politics quarrel'), item(3, 'meditation'), item(4, 'football scores tonight'), item(5, 'garden soil compost')];
  const data = prepare(items);
  const guess = (kind, strong, other = -1, n = 1) => learn(kind, trainingSet(data, { [items[0].url]: { value: 1, strong, title: items[0].title, source: 'S1' }, [items[n].url]: { value: other, title: items[n].title, source: 'other' } }))(data.vectors[2], 'S3').value;
  for (const kind of ['regression', 'neighbors']) assert.ok(guess(kind, true) > guess(kind, false), kind);
  assert.ok(guess('average', true, 1, 3) > guess('average', false, 1, 3), 'average');
});

test('uplifting and draining are learned apart from interest', () => {
  const item = (n, title) => ({ url: `https://a.test/${n}`, title, desc: '', source: `S${n}`, kind: 'article', date: Date.now(), linkedBy: [] });
  const items = [item(1, 'quiet garden film'), item(2, 'election fight panel'), item(3, 'another garden'), item(4, 'another election')], data = prepare(items);
  const said = (n, value) => ({ [items[n].url]: { value, title: items[n].title, source: items[n].source } });
  const r = { ...PRESETS[0], explore: 0, variety: 0, perSource: 99, weights: { ...PRESETS[0].weights, taste: 0, fresh: 0 } };
  const feed = buildFeed(data, r, { feel: { ...said(0, 1), ...said(1, -1) } }).feed.map(f => f.item.title);
  assert.ok(feed.indexOf('another garden') < feed.indexOf('another election'));
  assert.ok(!feed.includes('election fight panel'), 'a draining thing is gone');
  const none = buildFeed(data, r, { votes: said(0, 1) }).feed;
  assert.ok(none.every(f => f.parts.every(p => p.id !== 'feel')), 'likes alone teach nothing about peace');
});
