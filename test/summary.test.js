import test from 'node:test';
import assert from 'node:assert/strict';
import { shape, summarize } from '../src/summary.js';

const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });
const said = text => reply(200, { candidates: [{ content: { parts: [{ text }] } }] });

test('a summary keeps its gist and its timed points, and drops the rest', () => {
  const s = shape('```json\n{"gist":"A lake.","points":[{"at":"1:05","text":"One"},{"at":"1:02:03","text":"Two"},{"at":"later","text":"No time"},{"at":"[2:00 - 3:00]","text":"Range"},{"at":"2:00"}],"extra":1}\n```');
  assert.deepEqual(s, { gist: 'A lake.', points: [{ at: 65, text: 'One' }, { at: 3723, text: 'Two' }, { at: null, text: 'No time' }, { at: 120, text: 'Range' }] });
  assert.throws(() => shape('{"points":[]}'));
});

test('a summary asks about the right video, and says plainly what went wrong', async () => {
  let sent;
  const ask = async (url, o) => { sent = { url, ...o }; return said('{"gist":"Fine.","points":[]}')(); };
  assert.equal((await summarize('abcdefghijk', 'secret', ask)).gist, 'Fine.');
  assert.ok(sent.body.includes('watch?v=abcdefghijk') && !sent.url.includes('secret') && !sent.body.includes('secret'));
  await assert.rejects(summarize('a', 'k', reply(429, {})), /free limit/);
  await assert.rejects(summarize('a', 'k', reply(400, { error: { message: 'API key not valid' } })), /key/);
  await assert.rejects(summarize('a', 'k', reply(403, {})), /private, live or too long/);
  let n = 0;
  assert.equal((await summarize('a', 'k', (u, o) => n++ ? (assert.match(o.body, /"fps":0.1/), said('{"gist":"Long."}')()) : reply(500, {})())).gist, 'Long.');
  await assert.rejects(summarize('a', 'k', said('not json')), /garbled/);
});
