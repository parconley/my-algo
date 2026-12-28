// The Algo page: an essay you can play with. Every toy runs the real code from algo.js on a slice of your real feed.
import { KINDS, PRESETS, SIGNALS, buildFeed, learn, prepare, similarity, words } from './algo.js';
import { el, bars, breakdown, knob, plural } from './ui.js';

const p = (...t) => el('p', {}, ...t);
const part = (title, ...body) => el('section', {}, el('h2', {}, title), ...body);
const toy = (...body) => el('div', { className: 'toy' }, ...body);
const btn = (text, onclick, className = '') => el('button', { onclick, className }, text);
const live = () => el('p', { className: 'live' }, 'This is your real setting. Moving it changes your feed.');
const GREEN = '#2f6b57', RED = '#b4553f', PALE = '#cfd8d3', INK = '#1d2522';

/** Random numbers that come out the same each time, so a toy starts the same way for everyone. */
function dice(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }

/** A canvas that stays sharp and redraws when the page changes width. draw(ctx, width, height) */
function canvas(height, label, draw) {
  const c = el('canvas', { role: 'img', 'aria-label': label }); c.style.height = `${height}px`;
  c.redraw = () => {
    const w = c.clientWidth, d = devicePixelRatio || 1; if (!w) return;
    if (c.width !== Math.round(w * d)) { c.width = Math.round(w * d); c.height = height * d; }
    const x = c.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, height); draw(x, w, height);
  };
  new ResizeObserver(() => c.redraw()).observe(c);
  return c;
}
/** Let rows glide to their new places when their order changes. */
function glide(box, change) {
  const was = new Map([...box.children].map(c => [c.dataset.key, c.getBoundingClientRect().top]));
  change();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const c of box.children) {
    const from = was.get(c.dataset.key), by = from === undefined ? 0 : from - c.getBoundingClientRect().top;
    if (by || from === undefined) c.animate(from === undefined ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 350, easing: 'ease-out' });
  }
}

export function drawAlgo(root, { ages, kinds, items, you, recipe, sources, change }) {
  if (items.length < 30) { root.replaceChildren(p('This page plays with your own feed, so it needs one gather first. Come back in a minute.')); return; }
  const data = prepare(items);
  let r = structuredClone(recipe); if (r.order === 'newest') r.order = 'score';
  const listeners = []; // toys that redraw when a real setting moves
  let timer;
  const tell = () => { clearTimeout(timer); timer = setTimeout(() => { change(structuredClone(r)); for (const f of listeners) f(); }, 60); };

  root.replaceChildren(
    el('header', { className: 'lede' }, el('h1', {}, 'How this decides what you see'),
      p('Every feed you use runs on a handful of ideas. On most apps you can’t see them, let alone touch them. Here you can. Drag, press and break things: the toys below run the same code as your feed, on things from your feed.')),
    funnel(), numbers(), teach(), scoring(), bubble(), plate(),
    part('What the big apps do that this one doesn’t',
      p('They learn from what you do: every second watched, every pause. This one learns only from your votes. They compare you with millions of others: “people who watched this also watched that”. This one knows nobody but you, so it leans on the people you follow and what they link to.'),
      p('Their models are far larger, and very good at the goal they’re given. The goal is what you don’t get to see. Above, you set it.'),
      p('To go further, read ', ref('YouTube’s own paper on its recommendations', 'https://doi.org/10.1145/2959100.2959190'), ', ', ref('its follow-up on clicks versus satisfaction', 'https://doi.org/10.1145/3298689.3346997'), ', or ', ref('the code X published for its For You page', 'https://github.com/xai-org/x-algorithm'), '.')));

  // ---------------------------------------------------------------- 1. gather and filter
  function funnel() {
    const rand = dice(7), step = Math.max(1, Math.floor(ages.length / 2600)), dots = ages.filter((a, n) => n % step === 0).map(a => ({ a, x: rand(), y: rand(), now: 0 }));
    const say = p(), c = canvas(190, 'Every thing gathered, as dots. The ones too old for your feed have fallen.', (x, w, h) => {
      for (const d of dots) { const out = d.a > r.maxAge; x.fillStyle = out ? PALE : GREEN; x.globalAlpha = out ? 0.6 : 0.85; x.beginPath(); x.arc(4 + d.x * (w - 8), 6 + d.y * (h * 0.62) + d.now * (h * 0.36 * (1 - d.y * 0.6)), out ? 1.4 : 2, 0, 7); x.fill(); }
      x.globalAlpha = 1;
    });
    let frame;
    const settle = () => { cancelAnimationFrame(frame); let moving = false; for (const d of dots) { const to = d.a > r.maxAge ? 1 : 0; if (Math.abs(to - d.now) > 0.01) { d.now += (to - d.now) * 0.18; moving = true; } } c.redraw(); if (moving && c.isConnected) frame = requestAnimationFrame(settle); };
    const count = () => { const kept = ages.filter(a => a <= r.maxAge).length; say.replaceChildren(el('b', {}, ages.length.toLocaleString()), ' things gathered. ', el('b', {}, kept.toLocaleString()), ' still in the running. You’ll look at maybe thirty.'); };
    count(); setTimeout(settle, 50);
    return part('First, most things are thrown away',
      p(`Your ${sources.length} sources brought back everything below. Each dot is one video, paper, post or article. Before any clever math, simple rules drop most of them.`),
      toy(c, say, knob({ name: 'How far back to look', value: r.maxAge, min: 1, max: 365, step: 1, show: v => plural(v, 'day'), set: v => { r.maxAge = v; count(); settle(); tell(); } }), live()),
      p('This is the quietest and strongest step. What was never gathered, or got dropped here, can’t be rescued by anything that follows.'));
  }

  // ---------------------------------------------------------------- 2. words into numbers
  function numbers() {
    const df = new Map(); for (const v of data.vectors) for (const w of v.keys()) df.set(w, (df.get(w) ?? 0) + 1);
    const out = el('div', {}), input = el('input', { type: 'text', value: 'A new theory of attention and the brain', 'aria-label': 'Type a title' });
    const draw = () => {
      const count = new Map(); for (const w of words(input.value)) count.set(w, (count.get(w) ?? 0) + 1);
      const v = new Map([...count].map(([w, n]) => [w, n * Math.log((items.length + 1) / ((df.get(w) ?? 0) + 1))]));
      const len = Math.hypot(...v.values()) || 1; for (const [w, x] of v) v.set(w, x / len);
      const top = Math.max(...v.values(), 0.01);
      const near = data.vectors.map((o, n) => [similarity(v, o), n]).filter(([s]) => s > 0.02).sort((a, b) => b[0] - a[0]).slice(0, 4);
      out.replaceChildren(
        el('div', { className: 'weigh' }, (input.value.match(/[\p{L}\p{N}’'-]+/gu) ?? []).map(t => { const w = words(t)[0], x = v.get(w) ?? 0, s = el('span', { title: w ? `Found in ${df.get(w) ?? 0} of ${items.length}` : 'Too common to count' }, t); s.style.fontSize = `${15 + 26 * x / top}px`; s.style.opacity = x ? 0.45 + 0.55 * x / top : 0.35; return s; })),
        el('h3', {}, near.length ? 'Closest things in your feed' : 'Nothing in this slice of your feed shares those words'),
        near.length ? bars(near.map(([s, n]) => ({ name: items[n].title, value: s, text: `${Math.round(s * 100)}%` })), { plus: true }) : '');
    };
    input.oninput = draw; draw();
    return part('Then words become numbers',
      p('A computer can’t tell that two titles are about the same thing. It can compare numbers. So every word gets a weight: large if it’s rare, near zero if it’s everywhere. Type something and watch which words grow.'),
      toy(input, out),
      p('Two things are “similar” when their heavy words match. That’s crude: it has no idea that “car” and “automobile” are related. Big apps use networks that have learned such things. Everything after this step works the same way.'));
  }

  // ---------------------------------------------------------------- 3. learning, from scratch
  function teach() {
    const rand = dice(11), deck = [], used = new Set();
    // A few clusters of related titles, so there is something to learn.
    for (let tries = 0; deck.length < 16 && tries < 300; tries++) {
      const n = Math.floor(rand() * items.length); if (used.has(n)) continue;
      const near = data.vectors.map((v, m) => [similarity(data.vectors[n], v), m]).filter(([s, m]) => m !== n && s > 0.2 && s < 0.9 && !used.has(m)).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, m]) => m);
      if (near.length < 3) continue;
      for (const m of [n, ...near]) { used.add(m); deck.push(m); }
    }
    while (deck.length < 12) deck.push(Math.floor(rand() * items.length));
    deck.sort(() => rand() - 0.5);
    let at = 0, votes = [], hits = [];
    const box = el('div', {});
    const vote = (y, weight = 1) => { const n = deck[at], g = guess(n); if (g) hits.push((g > 0) === (y === 1)); votes.push({ v: data.vectors[n], source: items[n].source, title: items[n].title, y, weight }); at++; draw(); };
    const model = () => votes.length ? learn('regression', votes) : null;
    const guess = n => model()?.(data.vectors[n], items[n].source).value ?? 0;
    const draw = () => {
      const m = model(), g = at < deck.length ? guess(deck[at]) : 0, w = m ? [...m.weights].sort((a, b) => b[1] - a[1]) : [];
      const show = [...new Map([...w.slice(0, 5), ...w.slice(-5)].filter(([, x]) => Math.abs(x) > 0.05))].sort((a, b) => b[1] - a[1]);
      box.replaceChildren(
        at < deck.length ? el('div', { className: 'quiz' }, el('p', { className: 'title' }, items[deck[at]].title), el('p', { className: 'fine' }, items[deck[at]].source),
          el('p', {}, !votes.length ? 'It knows nothing about you yet.' : Math.abs(g) < 0.03 ? 'Its guess: no idea.' : `Its guess: ${Math.round((g + 1) * 50)}% likely you’ll like it.`),
          el('div', { className: 'row' }, btn('Like', () => vote(1), 'yes'), btn('Strong like', () => vote(1, 3), 'yes'), btn('Dislike', () => vote(0), 'nope')))
          : el('div', { className: 'quiz' }, el('p', { className: 'title' }, `It guessed ${hits.filter(Boolean).length} of ${hits.length} right.`), p('A coin would get about half.'), el('div', { className: 'row' }, btn('Start over', () => { at = 0; votes = []; hits = []; draw(); }))),
        show.length > 0 && el('h3', {}, `What it believes after ${plural(votes.length, 'vote')}`),
        show.length > 0 && bars(show.map(([k, value]) => ({ name: k.startsWith('from:') ? `Source: ${k.slice(5)}` : k, value }))));
    };
    draw();
    const real = Object.keys(you.votes).length;
    return part('Now teach it something',
      p('Machine learning sounds grand. Here it is. Pretend to be someone, say a person who only likes papers about brains, and vote as they would. Watch its beliefs form.'),
      toy(box, el('p', { className: 'fine' }, 'Practice only. These votes don’t touch your feed.')),
      p('After each vote it asks: how wrong was my guess? Then it nudges the weight of every word in that title a little in the right direction. Guess, compare, nudge. A giant network does the same with billions of weights.'),
      p('A strong like, one you click twice, nudges three times as hard. Try one and watch the bars jump. If everything is a strong like, nothing stands out, so save it for the things you’d hate to have missed.'),
      p('Your real feed does this twice. Like and Dislike teach it what interests you. The sun and the cloud teach it how things leave you: uplifted or drained. Keeping the two apart is how it can tell a gripping thing from a good one.'),
      p(real ? `Your real feed has learned from ${plural(real, 'vote')} so far.` : 'Your real feed has no votes yet, so for now it runs on the settings below. Every Like changes that.'));
  }

  // ---------------------------------------------------------------- 4. adding it up
  function scoring() {
    const list = el('ol', { className: 'ranks' }), about = p(), names = el('div', { className: 'row' }), dials = el('div', { className: 'dials' });
    let open = null;
    const draw = () => {
      const { feed } = buildFeed(data, { ...r, explore: 0, mix: Object.fromEntries(Object.keys(KINDS).map(k => [k, 1])) }, { ...you, hidden: [] }, { size: 7 });
      glide(list, () => list.replaceChildren(...feed.map(f => {
        const li = el('li', {}, btn(f.item.title, () => { open = open === f.item.url ? null : f.item.url; draw(); }), el('span', { className: 'fine' }, `${f.item.source} · ${f.score.toFixed(2)}`), open === f.item.url && breakdown(f));
        li.dataset.key = f.item.url; return li;
      })));
    };
    const presets = PRESETS.filter(x => x.order !== 'newest');
    const dialsNow = () => dials.replaceChildren(...['fresh', 'small', 'trusted', 'crowd', 'heat', 'taste', 'feel', 'claude'].map(id => knob({ ...SIGNALS[id], value: r.weights[id], min: -2, max: 2, step: 0.25, show: v => v ? (v > 0 ? '+' : '−') + Math.abs(v) : 'off', set: v => { r.weights[id] = v; draw(); tell(); } })));
    const pressed = () => { for (const b of names.children) b.setAttribute('aria-pressed', String(b.dataset.id === r.id)); about.textContent = r.about; };
    names.append(...presets.map(x => { const b = btn(x.name, () => { const { maxAge } = r; r = structuredClone(x); r.maxAge = Math.max(maxAge, x.maxAge); pressed(); dialsNow(); draw(); tell(); }); b.dataset.id = x.id; return b; }));
    pressed(); dialsNow(); draw();
    return part('Then it all gets added up',
      p('Each thing gets a few numbers: how new it is, how popular, how often its author posts, whether you’d like it. Multiply each by how much you care, add, sort. That’s the ranking, all of it.'),
      p('So the real question was never the math. It’s what you tell it to want. Press “Engagement machine” to see what most apps want, then press your way back.'),
      toy(names, about, list, el('p', { className: 'fine' }, 'Press a title to see its sum.'), el('details', {}, el('summary', {}, 'Turn the dials yourself'), dials), live()));
  }

  // ---------------------------------------------------------------- 5. the bubble
  function bubble() {
    const LOVES = [[0.2, 0.7, 0.13], [0.55, 0.22, 0.12], [0.86, 0.68, 0.12]]; // three interests; it only knows the first
    let dots, order, rand, going, explore = 0;
    const say = p(), near = (a, b) => Math.hypot((a.x - b.x) * 2, a.y - b.y);
    const c = canvas(280, 'A map of topics. The algorithm shows things one by one and learns which are liked.', (x, w, h) => {
      const px = d => [10 + d.x * (w - 20), 10 + d.y * (h - 20)];
      LOVES.forEach(([lx, ly, lr], n) => { const [a, b] = px({ x: lx, y: ly }), found = dots.some(d => d.liked && d.love === n); x.beginPath(); x.ellipse(a, b, lr * (w - 20) / 2 + 12, lr * (h - 20) + 12, 0, 0, 7); x.fillStyle = found ? '#dfeae4' : '#eef1ef'; x.fill(); x.fillStyle = found ? GREEN : '#7d8a84'; x.font = 'italic 14px Georgia, serif'; x.textAlign = 'center'; x.fillText(found ? 'found' : 'you’d love this', a, b + (ly > 0.5 ? 1 : -1) * (lr * (h - 20) + 26) * (ly > 0.5 ? -1 : -1)); });
      for (const d of dots) { const [a, b] = px(d); x.beginPath(); x.arc(a, b, d.seen ? 5 : 3, 0, 7); x.fillStyle = d.liked ? GREEN : d.seen ? RED : '#c3cdc8'; x.fill(); }
      const last = order.at(-1); if (last) { const [a, b] = px(last); x.beginPath(); x.arc(a, b, 9, 0, 7); x.strokeStyle = INK; x.lineWidth = 1.5; x.stroke(); }
    });
    const love = d => LOVES.findIndex(([x, y, s]) => near(d, { x, y }) < s * 1.05);
    const reset = () => { rand = dice(23); dots = Array.from({ length: 300 }, () => ({ x: rand(), y: rand() })); for (const d of dots) d.love = love(d); order = []; show(dots.find(d => d.love === 0)); };
    const show = d => { d.seen = true; d.liked = d.love >= 0; order.push(d); };
    const step = () => {
      const left = dots.filter(d => !d.seen);
      if (rand() < explore) show(left[Math.floor(rand() * left.length)]);
      else {
        const pull = (d, list, reach) => list.reduce((m, o) => Math.max(m, Math.exp(-((near(d, o) / reach) ** 2))), 0), yes = order.filter(o => o.liked), no = order.filter(o => !o.liked);
        show(left.map(d => [pull(d, yes, 0.12) - 0.6 * pull(d, no, 0.06), d]).sort((a, b) => b[0] - a[0])[0][1]);
      }
      c.redraw();
    };
    const result = () => { const found = new Set(order.filter(o => o.liked).map(o => o.love)).size, liked = order.filter(o => o.liked).length; return `Showed 45 things. You liked ${liked}. It found ${found} of your 3 interests${found === 1 ? ', and will never know about the others.' : '.'}`; };
    const play = () => { clearInterval(going); reset(); say.textContent = 'Watching what you like…'; going = setInterval(() => { if (!c.isConnected) return clearInterval(going); if (order.length >= 45) { clearInterval(going); say.textContent = result(); return; } step(); }, 90); };
    reset(); say.textContent = 'It has seen you like one thing. Press play.';
    return part('Why a feed closes in on you',
      p('Picture every topic as a map. You have three interests. The algorithm has noticed one. It shows you something, sees if you like it, and picks the next from what it has learned.'),
      toy(c, say, el('div', { className: 'row' }, btn('Play', play)),
        knob({ name: 'Share of picks made at random', value: 0, min: 0, max: 0.5, step: 0.05, show: v => `${Math.round(v * 100)}%`, set: v => { explore = v; play(); } })),
      p('With no randomness it keeps serving the thing it knows. It isn’t wrong: you do like it. It just never finds out what else you’d love. A few random picks cost you some duds and open the rest of the map.'),
      toy(knob({ name: 'Random picks in your feed', value: r.explore, min: 0, max: 0.5, step: 0.05, show: v => v ? `${Math.round(v * 100)}%` : 'none', set: v => { r.explore = v; tell(); } }), live()));
  }

  // ---------------------------------------------------------------- 6. the mix
  function plate() {
    const HUES = { video: '#b4553f', podcast: '#7a5c8e', article: '#2f6b57', paper: '#2e5c8a', post: '#b08a3c', report: '#1d2522' };
    const row = el('div', { className: 'plate' }), have = new Set(kinds), dials = el('div', { className: 'dials' });
    const draw = () => {
      const on = Object.keys(KINDS).filter(k => have.has(k) && r.mix[k] > 0), total = on.reduce((t, k) => t + r.mix[k], 0), took = {};
      // The same rule the feed uses: whichever kind is furthest behind its share goes next.
      const slots = total ? Array.from({ length: 24 }, (_, n) => { const k = on.toSorted((a, b) => r.mix[b] / total * (n + 1) - (took[b] ?? 0) - (r.mix[a] / total * (n + 1) - (took[a] ?? 0)))[0]; took[k] = (took[k] ?? 0) + 1; return k; }) : [];
      row.replaceChildren(...slots.map(k => { const s = el('span', { title: KINDS[k] }); s.style.background = HUES[k]; return s; }));
    };
    const fillDials = () => dials.replaceChildren(...Object.keys(KINDS).filter(k => have.has(k)).map(k => { const d = knob({ name: KINDS[k], value: r.mix[k], min: 0, max: 10, step: 1, show: v => v || 'none', set: v => { r.mix[k] = v; draw(); tell(); } }); d.style.setProperty('--dot', HUES[k]); d.classList.add('dotted'); return d; }));
    draw(); fillDials(); listeners.push(() => { draw(); if (!dials.contains(document.activeElement)) fillDials(); });
    return part('Last, it sets the table',
      p('Is a good podcast better than a good paper? No score can say. So each kind gets a share of the page, and competes only with its own kind. These are your next 24 places.'),
      toy(row, dials, live()));
  }
}
const ref = (text, href) => el('a', { href, target: '_blank', rel: 'noopener' }, text);
