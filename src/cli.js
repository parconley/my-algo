// Change your sources from the command line, or ask Claude Code to do it for you. The app notices by itself.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TYPES, isClaude, upgrade, withId } from './sources.js';
import { parseOpml, parseTakeout } from './parse.js';
import { nameLinks } from './gather.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), DATA = process.env.MY_ALGO_DATA ?? path.join(ROOT, 'data'), FILE = path.join(DATA, 'sources.json');
const HELP = `npm run sources                                   list them
npm run sources -- types                          every type you can add
npm run sources -- add <type> <query>             for example: add podcast "Conversations with Tyler"
npm run sources -- add claude-report "<name>" "<question>" [day|week|once]
npm run sources -- add claude-person "<name>" "<who they are>" [day|week|once]
npm run sources -- add claude-finds "<name>" "<what to look for>" [day|week|once]
npm run sources -- fill <id> <file.json>          add what was read in your browser (xlist, explore)
npm run sources -- remove <id>
npm run sources -- import <file>                  an OPML file, or subscriptions.csv from Google Takeout`;

const [cmd = 'list', ...rest] = process.argv.slice(2);
const read = f => readFile(f, 'utf8');
const { sources } = upgrade(JSON.parse(await read(FILE).catch(() => read(path.join(ROOT, 'defaults/sources.json')))));
async function save() { await mkdir(DATA, { recursive: true }); await writeFile(FILE + '.tmp', JSON.stringify({ sources }, null, 1)); await rename(FILE + '.tmp', FILE); }
const put = s => { if (sources.some(x => x.type === s.type && x.query === s.query && x.name === s.name)) return null; const made = withId(sources, s); sources.push(made); return made; };

try {
  if (cmd === 'list') for (const s of sources) console.log(`${s.id}  |  ${TYPES[s.type]?.name ?? s.type}  |  ${s.name}${s.every ? `  |  every ${s.every}: ${s.query}` : ''}`);
  else if (cmd === 'types') for (const [id, t] of Object.entries(TYPES)) console.log(`${id.padEnd(15)} ${t.what}`);
  else if (cmd === 'add') {
    const [type, a, b, every = 'week'] = rest;
    if (!TYPES[type] || !a) throw new Error(`Use: add <type> <query>. Types: ${Object.keys(TYPES).join(', ')}`);
    let s;
    if (isClaude({ type })) {
      if (!b || !['day', 'week', 'once'].includes(every)) throw new Error(`Use: add ${type} "<name>" "<question>" [day|week|once]`);
      s = { type, name: a, query: b, every };
    } else {
      s = { type, ...await TYPES[type].add(a) };
      if (TYPES[type].get) {
      const got = (await TYPES[type].get(s)).filter(Boolean); // a source that gives nothing is a typo, so find out now
      if (!got.length) throw new Error('That gave nothing back, so it was not added');
      }
      if (b) s.name = b;
    }
    const made = put(s);
    if (made) { await save(); console.log(`Added ${made.id}`); } else console.log('Already there.');
  } else if (cmd === 'fill') {
    const s = sources.find(s => s.id === rest[0]), shape = TYPES[s?.type]?.shape;
    if (!shape) throw new Error('No source with that id takes a file');
    let got = JSON.parse(await read(rest[1])).map(shape).filter(i => i && Number.isFinite(i.date)).map(i => ({ ...i, linkedBy: [], src: [s.id] }));
    // Posts that came as ids only: X's embed service knows what they say.
    const bare = got.filter(i => !i.named), dates = new Map(got.map(i => [i.url, i.date]));
    for (let n = 0; n < bare.length; n += 200) await nameLinks(bare.slice(n, n + 200).map(i => (i.found = true, i)));
    got = got.filter(i => i.named && i.title).map(({ found, dated, ...i }) => ({ ...i, date: dates.get(i.url) }));
    if (!got.length) throw new Error('Nothing usable in that file');
    const file = path.join(DATA, 'answers.json'), all = JSON.parse(await read(file).catch(() => '{"at":0,"answers":{},"errors":{}}'));
    const items = [...new Map([...(all.answers[s.id]?.[0]?.items ?? []), ...got].map(i => [i.url, i])).values()].sort((a, b) => b.date - a.date).slice(0, 600);
    all.at = Date.now(); all.answers[s.id] = [{ at: all.at, filled: true, items }];
    await writeFile(file + '.tmp', JSON.stringify(all, null, 1)); await rename(file + '.tmp', file);
    console.log(`${got.length} read, ${items.length} kept.`);
  } else if (cmd === 'remove') {
    const at = sources.findIndex(s => s.id === rest[0]);
    if (at < 0) throw new Error('No source has that id');
    const [gone] = sources.splice(at, 1); await save(); console.log(`Removed ${gone.name}`);
  } else if (cmd === 'import') {
    const text = await read(rest[0]), feeds = /<opml/i.test(text) ? parseOpml(text) : parseTakeout(text);
    const { sources: found } = upgrade({ feeds }); let n = 0;
    for (const { id, ...s } of found) if (!isClaude(s) && !sources.some(x => x.query === s.query)) { put(s); n++; }
    await save(); console.log(`Added ${n} sources.`);
  } else console.log(HELP);
} catch (e) { console.error(e.message); process.exitCode = 1; }
