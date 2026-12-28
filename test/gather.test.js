import test from 'node:test';
import assert from 'node:assert/strict';
import { merge } from '../src/gather.js';

test('an episode stays an episode when its newsletter lists it too, in either order', () => {
  const now = Date.now(), base = { url: 'https://show.com/p/1', title: 'One', source: 'Show', date: now - 1000, audio: 'https://show.com/1.mp3' };
  const show = { got: [{ ...base, kind: 'podcast', src: ['podcast-show'] }] }, letter = { got: [{ ...base, kind: 'article', platform: 'substack', src: ['newsletter-show'] }] };
  for (const order of [[show, letter], [letter, show]]) {
    const [i] = merge([], order, now);
    assert.equal(i.kind, 'podcast'); assert.equal(i.platform, undefined); assert.equal(i.src.length, 2);
  }
});
