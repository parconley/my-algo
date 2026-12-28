import test from 'node:test';
import assert from 'node:assert/strict';
import { read } from '../src/read.js';
import { TYPES } from '../src/sources.js';

test('a Hacker News story says why when its page has no text, and still shows the comments', async t => {
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  const at = (page, status = 200) => { globalThis.fetch = async url => /item\/(\d+)/.test(url) ? Response.json(url.includes('/item/9') ? { by: 'ann', time: 1, text: 'Nice', kids: url.includes('/item/90') ? [] : [90, 91] } : { kids: [9] }) : new Response(page, { status }); };
  const item = n => ({ url: `https://example.org/story-${n}`, talk: `https://news.ycombinator.com/item?id=${n}`, platform: 'hn', kind: 'article' });
  at('<html><head><meta property="og:description" content="What it is about"></head><body><div id="app"></div></body></html>');
  const drawn = await read(item(1));
  assert.match(drawn.note, /in a browser/); assert.equal(drawn.body[0].runs[0].s, 'What it is about'); assert.equal(drawn.talk.list.length, 1); assert.equal(drawn.talk.list[0].kids.length, 2);
  at('no', 403);
  const shut = await read(item(2));
  assert.match(shut.note, /turns apps away/); assert.equal(shut.talk.list.length, 1);
});

test('what is read in the browser keeps the thread, and only well-formed ids', () => {
  const post = TYPES.xlist.shape({ id: '2', handle: 'ann', at: '2026-12-25T00:00:00Z', text: 'Yes', thread: [{ id: '1', handle: 'bob', name: 'Bob', text: 'Is it?', at: '2026-12-24T00:00:00Z' }, { id: '2', handle: 'ann', text: 'Yes', at: '2026-12-25T00:00:00Z' }, { id: 'x"', handle: 'eve' }] });
  assert.deepEqual(post.thread.map(p => p.url), ['https://x.com/bob/status/1', 'https://x.com/ann/status/2']);
  assert.equal(TYPES.explore.shape({ id: 'Ab1', title: 'Pond', by: 'Tam', at: '2026-12-01' }).url, 'https://claude.ai/artifact/Ab1');
  assert.equal(TYPES.explore.shape({ id: '../x', title: 'Pond', at: '2026-12-01' }), null);
});
