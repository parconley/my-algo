import test from 'node:test';
import assert from 'node:assert/strict';
import { shape, split, summarize, summarizeAudio } from '../src/summary.js';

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

test('an episode is lent to Google and always taken back', async () => {
  const run = async answer => {
    const calls = [], send = async (url, o = {}) => {
      calls.push(`${o.method ?? 'GET'} ${new URL(url).pathname}`);
      if (url.includes('show.test')) return new Response('sound', { headers: { 'content-type': 'audio/x-m4a' } });
      if (url.endsWith('/upload/v1beta/files')) return new Response('{}', { headers: { 'x-goog-upload-url': 'https://generativelanguage.googleapis.com/upload/here' } });
      if (url.endsWith('/upload/here')) return new Response(JSON.stringify({ file: { name: 'files/1', uri: 'https://g/1', state: 'ACTIVE' } }));
      if (url.includes(':generateContent')) { assert.match(o.body, /audio\/mp4/); return answer(); }
      return new Response('{}');
    };
    const got = await summarizeAudio('https://show.test/1.m4a', 'k', send).catch(e => e.message);
    assert.equal(calls.at(-1), 'DELETE /v1beta/files/1');
    return got;
  };
  assert.equal((await run(said('{"gist":"Heard.","points":[]}'))).gist, 'Heard.');
  assert.match(await run(reply(429, {})), /free limit/);
  assert.match(await summarizeAudio('https://show.test/1.mp3', 'k', reply(404, {})).catch(e => e.message), /couldn’t be fetched/);
});

test('a long recording is cut every ten minutes, and times count from the start of the whole', () => {
  // 128 kbps, 44.1 kHz: 417 bytes and 1152 samples a frame.
  const frame = Buffer.alloc(417); frame.writeUInt32BE(0xfffb9000); const minutes = n => Buffer.concat(Array(Math.ceil(n * 60 * 44100 / 1152)).fill(frame));
  const { starts, parts } = split(minutes(25));
  assert.deepEqual(starts.map(Math.round), [0, 600, 1200]);
  assert.equal(parts.length, 3); assert.equal(parts[1].readUInt32BE(0), 0xfffb9000);
  assert.equal(split(minutes(5)), null);
});

test('each part is asked about on its own, and its times are moved to where the part begins', async () => {
  const frame = Buffer.alloc(417); frame.writeUInt32BE(0xfffb9000); const sound = Buffer.concat(Array(Math.ceil(25 * 60 * 44100 / 1152)).fill(frame));
  let files = 0, gone = 0;
  const send = async (url, o = {}) => {
    if (url.includes('show.test')) return new Response(sound, { headers: { 'content-type': 'audio/mpeg' } });
    if (url.endsWith('/upload/v1beta/files')) return new Response('{}', { headers: { 'x-goog-upload-url': 'https://generativelanguage.googleapis.com/upload/here' } });
    if (url.endsWith('/upload/here')) return new Response(JSON.stringify({ file: { name: `files/${++files}`, uri: `g${files}`, state: 'ACTIVE' } }));
    if (o.method === 'DELETE') { gone++; return new Response('{}'); }
    return JSON.parse(o.body).contents[0].parts[0].file_data ? said('{"points":[{"at":"1:05","text":"A note"}]}')() : said('{"gist":"All of it.","picks":[1,3]}')();
  };
  const s = await summarizeAudio('https://show.test/1.mp3', 'k', send);
  assert.equal(s.gist, 'All of it.'); assert.deepEqual(s.points.map(p => p.at), [65, 1265]); assert.equal(files, 3); assert.equal(gone, 3);
});

test('a short wait asked for by Google is waited out, a long one is not', async () => {
  const frame = Buffer.alloc(5), run = async delay => {
    let asked = 0;
    const send = async (url, o = {}) => {
      if (url.includes('show.test')) return new Response(frame, { headers: { 'content-type': 'audio/mp4' } });
      if (url.endsWith('/upload/v1beta/files')) return new Response('{}', { headers: { 'x-goog-upload-url': 'https://generativelanguage.googleapis.com/upload/here' } });
      if (url.endsWith('/upload/here')) return new Response(JSON.stringify({ file: { name: 'files/1', uri: 'g', state: 'ACTIVE' } }));
      if (o.method === 'DELETE') return new Response('{}');
      return asked++ ? said('{"gist":"Heard.","points":[]}')() : reply(429, { error: { details: [{ retryDelay: delay }] } })();
    };
    return summarizeAudio('https://show.test/1.m4a', 'k', send).then(s => s.gist, e => e.message);
  };
  assert.equal(await run('0.1s'), 'Heard.');
  assert.match(await run('3600s'), /free limit/);
});
