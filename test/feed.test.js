import test from 'node:test';
import assert from 'node:assert/strict';
import { page, watch, fromSource } from '../src/feed.js';
import { PRESETS } from '../public/algo.js';

const now = Date.now(), recipe = { ...PRESETS[0], explore: 0 };
const vid = (n, title, source = `Channel ${n}`) => ({ url: `https://www.youtube.com/watch?v=${String(n).padStart(11, '0')}`, title, desc: '', kind: 'video', source, date: now - n * 36e5, linkedBy: [] });
const items = [vid(1, 'Sourdough bread baking basics'), vid(2, 'Chess openings explained'), vid(3, 'Rye sourdough bread at home'), vid(4, 'Fixing a bicycle chain'), vid(5, 'Garden tomatoes in winter')];
const you = () => ({ votes: {}, hidden: [], topics: [], muted: [], blocked: [], saved: {} });
const ask = (y, extra) => page({ items, you: y }, { recipe, ...extra });

test('liking something brings up the closest thing next', () => {
  const y = you(); y.votes[items[0].url] = { value: 1, title: items[0].title, source: items[0].source, at: now };
  const [first] = ask(y, { like: items[0].url, skip: [items[0].url] });
  assert.equal(first.item.url, items[2].url);
  assert.equal(first.liked, items[0].title);
});

test('disliked, blocked and already shown things stay away', () => {
  const y = you(); y.votes[items[1].url] = { value: -1, title: 'x', source: 'y', at: now }; y.blocked = ['Channel 3'];
  assert.deepEqual(ask(y, { skip: [items[3].url] }).map(f => f.item.url).sort(), [items[0].url, items[4].url]);
});

test('the Library lists likes and dislikes, even after an item is gone', () => {
  const y = you(), gone = vid(9, 'Old video');
  y.votes = { [gone.url]: { value: 1, at: 1, item: gone }, [items[1].url]: { value: -1, at: 2 } };
  assert.deepEqual(ask(y, { view: 'liked' }).map(f => f.item.title), ['Old video']);
  assert.deepEqual(ask(y, { view: 'disliked' }).map(f => f.item.url), [items[1].url]);
});

test('up next is your For you page, without what you just watched', () => {
  const id = items[0].url.slice(-11);
  assert.deepEqual(watch({ items, you: you() }, { id, recipe }).next.map(i => i.url), ask(you(), { seen: [items[0].url] }).map(f => f.item.url));
  assert.ok(!watch({ items, you: you() }, { id, recipe }).next.some(i => i.url === items[0].url));
  assert.ok(!watch({ items, you: you() }, { id, recipe, seen: [items[2].url] }).next.some(i => i.url === items[2].url));
  assert.throws(() => watch({ items, you: you() }, { id: 'nothinghere', recipe }));
});

test('a person gathers their own things and whatever names them', () => {
  const s = { id: 'claude-person-ada-day', type: 'claude-person', name: 'Ada Day' };
  const all = [{ ...vid(1, 'Her talk'), src: [s.id] }, vid(2, 'An interview with Ada Day'), vid(3, 'Ada Daytona races'), vid(4, 'Other')];
  assert.deepEqual(fromSource(all, s).map(i => i.title), ['Her talk', 'An interview with Ada Day']);
});

test('what Claude just brought back comes first, mixed with your own ranking', () => {
  const pick = { why: 'x', at: now }, rep = { url: 'report:a/1', title: 'A report', desc: '', kind: 'report', source: 'R', date: now, linkedBy: [], pick };
  const all = [...items, { ...vid(8, 'A find'), pick }, rep], got = page({ items: all, you: you() }, { recipe, size: 5 }).map(f => f.item.title);
  assert.deepEqual(got.slice(0, 2), ['A report', 'A find']);
  assert.equal(new Set(got).size, 5);
  assert.ok(!page({ items: all, you: { ...you(), hidden: [rep.url] } }, { recipe }).some(f => f.item.url === rep.url));
});

test('a video opens with Up next in every preset, newest first included', async () => {
  const { watch } = await import('../src/feed.js'), { PRESETS } = await import('../public/algo.js');
  const items = ['one', 'two', 'three'].map((id, n) => ({ url: `https://www.youtube.com/watch?v=${id}`, title: `Calm garden ${id}`, desc: '', kind: 'video', platform: 'youtube', source: `S${n}`, date: Date.now() - n * 1000, linkedBy: [] }));
  const you = { votes: {}, hidden: [], topics: [], muted: [], blocked: [], saved: {} };
  for (const recipe of PRESETS) assert.equal(watch({ items, you }, { id: 'one', recipe }).next.length, 2, recipe.id);
});

test('For you does not repeat what it has already shown, and you can still find it', () => {
  const [first] = ask(you()), y = { ...you(), shown: { [first.item.url]: 5 } };
  assert.ok(!ask(y).some(f => f.item.url === first.item.url));
  assert.deepEqual(ask(y, { view: 'shown' }).map(f => f.item.url), [first.item.url]);
});

test('what you voted on or saved is done, whether or not you liked it', () => {
  const y = you(); y.votes[items[0].url] = { value: 1, title: 'x', source: 'y', at: now }; y.feel = { [items[1].url]: { value: 1, at: now } }; y.saved = { [items[2].url]: { ...items[2], savedAt: now } };
  assert.deepEqual(ask(y).map(f => f.item.url).sort(), [items[3].url, items[4].url]);
});

test('the same story from two places is shown once', () => {
  const title = 'How the world wiped out smallpox', copy = { ...vid(6, title), url: 'https://a.com/1', kind: 'article', source: 'A' }, other = { ...copy, url: 'https://b.com/2', source: 'B', title: 'How the World Wiped Out Smallpox!' };
  const old = { ...copy, url: 'https://c.com/3', source: 'C', date: now - 45 * 864e5 }, all = [...items, copy, other, old], urls = y => page({ items: all, you: y }, { recipe }).map(f => f.item.url);
  assert.equal(urls(you()).filter(u => [copy.url, other.url].includes(u)).length, 1);
  const after = urls({ ...you(), shown: { [copy.url]: now } });
  assert.ok(!after.includes(other.url)); assert.ok(after.includes(old.url), 'an old piece that only shares a title is something else');
});
