import test from 'node:test';
import assert from 'node:assert/strict';
import { article, blocks, card } from '../src/read.js';

const text = bs => bs.map(b => `${b.t}:${b.runs?.map(r => r.s).join('') ?? b.src}`);

test('a page becomes plain blocks, and nothing that could run survives', () => {
  const bs = blocks('<h2>Hi</h2><p>One <b>two</b> <a href="/x">three</a><script>alert(1)</script></p><a href="javascript:alert(1)">bad</a><ul><li><p>a</p></li></ul><blockquote><p>q</p></blockquote><pre>x\n  y</pre><img src="/p.png"><img src="http://a.test/i.png">', 'https://a.test/post');
  assert.deepEqual(text(bs), ['h:Hi', 'p:One two three', 'p:bad', 'li:a', 'quote:q', 'code:x\n  y', 'img:https://a.test/p.png']);
  assert.equal(bs[1].runs.at(-1).a, 'https://a.test/x');
  assert.equal(bs[2].runs[0].a, undefined);
});

test('the article is found, without menus and ads', () => {
  const long = 'Words that matter. '.repeat(40), html = `<body><nav>Menu</nav><div class="x"><div class="entry-content"><p>${long}</p><div><p>Advertisement</p></div><p><a href="/1">Related story one</a></p><p>End.</p></div></div><p>Footer</p></body>`;
  assert.deepEqual(text(article(html, 'https://a.test/')), [`p:${long.trim()}`, 'p:End.']);
  assert.deepEqual(article('<body><p>Too little.</p></body>', 'https://a.test/'), []);
});

test('a list of links from a blog’s own feed is kept', () => {
  assert.equal(blocks('<p>1. <a href="https://b.test">A good piece.</a></p>', 'https://a.test/', true).length, 1);
});

test('the picture a page offers is used only if it is safe to load', () => {
  assert.equal(card('<meta property="og:image" content="/a.jpg"><meta name="description" content="D &amp; E">', 'https://a.test/p').img, 'https://a.test/a.jpg');
  assert.equal(card('<meta property="og:image" content="javascript:1">', 'https://a.test/p').img, null);
});
