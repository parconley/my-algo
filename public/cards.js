// Each thing is drawn the way its own site draws it. One function per format.
// To add a format: write a function here, and a rule for it in formatOf().
import { el, icon, short, plural, names, hostOf, when, note, scene } from './ui.js';

export const videoId = i => i.kind === 'video' ? new URL(i.url).searchParams.get('v') : null;

export function formatOf(i) {
  if (i.kind === 'report' || i.kind === 'podcast') return i.kind;
  const host = hostOf(i);
  if (videoId(i)) return 'youtube';
  if (['x', 'bluesky', 'toot', 'stack', 'arena', 'claude'].includes(i.platform)) return i.platform;
  if (i.kind === 'paper') return host === 'arxiv.org' ? 'arxiv' : 'journal';
  if (i.platform === 'hn' || i.platform === 'lobsters') return i.platform;
  if (host === 'github.com' && /^\/[^/]+\/[^/]+$/.test(new URL(i.url).pathname)) return 'github';
  if (i.platform === 'substack' || i.platform === 'mastodon') return i.platform;
  return 'web';
}

const LABELS = { youtube: 'YouTube', x: 'X', bluesky: 'Bluesky', toot: 'Mastodon' };

// ---------------------------------------------------------------- shared parts

/** Choices about this browser, not about ranking. */
export const prefs = {
  get: (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
/** Point at a video for a moment and it plays, muted. */
export function preview(thumb, id) {
  let timer;
  thumb.addEventListener('pointerenter', e => {
    if (e.pointerType !== 'mouse' || !prefs.get('preview', true)) return;
    timer = setTimeout(() => thumb.append(el('iframe', { className: 'peek', tabIndex: -1, src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&controls=0&start=5&playsinline=1&rel=0`, allow: 'autoplay', title: 'Preview', referrerPolicy: 'strict-origin-when-cross-origin' })), 700);
  });
  thumb.addEventListener('pointerleave', () => { clearTimeout(timer); thumb.querySelector('.peek')?.remove(); });
}

// Real posts from X. Ours shows at once, and X's own replaces it when it has loaded. If X is blocked, ours stays.
const nearby = new IntersectionObserver(list => { for (const e of list) if (e.isIntersecting) { nearby.unobserve(e.target); e.target.load(); } }, { rootMargin: '700px' });
const embeds = new Map();
addEventListener('message', e => {
  if (e.origin !== 'https://platform.twitter.com') return;
  for (const [frame, tweet] of embeds) {
    if (!frame.isConnected) { embeds.delete(frame); continue; }
    if (frame.contentWindow !== e.source) continue;
    const m = (typeof e.data === 'string' ? JSON.parse(e.data) : e.data)?.['twttr.embed'], height = m?.method === 'twttr.private.resize' && m.params?.[0]?.height;
    if (height > 120) { frame.style.height = `${height}px`; tweet.classList.add('real'); }
  }
});

/** The site's own icon if it has one, otherwise the initial. The color is fixed per name. */
export function avatar(i) {
  if (i.avatar) return el('img', { className: 'avatar', src: i.avatar, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' });
  let n = 0; for (const c of i.source) n = (n * 31 + c.codePointAt(0)) % 360;
  const letter = [...i.source.replace(/^(the|a) /i, '').replace(/[^\p{L}\p{N}]/gu, '')][0]?.toUpperCase() ?? '•';
  const a = el('span', { className: 'avatar', 'aria-hidden': 'true' }, letter);
  a.style.setProperty('--hue', n);
  if (i.kind === 'article') {
    const tries = ['apple-touch-icon.png', 'favicon.ico'], img = el('img', { alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' });
    const next = () => { const file = tries.shift(); if (file) img.src = `https://${new URL(i.url).hostname}/${file}`; else img.remove(); };
    img.onerror = next; img.onload = () => { if (img.naturalWidth < 16) next(); else a.classList.add('has'); };
    next(); a.append(img);
  }
  return a;
}
/** Everything opens here, in the app. Only "Open on ..." leaves it. */
export const wayIn = i => i.kind === 'report' ? `#${i.url.replace(':', '/')}` : videoId(i) ? `#watch/${videoId(i)}` : `#read/${encodeURIComponent(i.url)}`;
const link = (i, cls, ...kids) => el('a', { className: cls, href: wayIn(i) }, ...kids);
function photo(i, src = i.img) {
  if (!src) return null;
  const img = el('img', { src, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' }), box = link(i, 'photo', img);
  box.tabIndex = -1;
  img.onerror = () => box.remove(); // a missing picture shouldn't leave a hole
  return box;
}
/** Linked articles have no summary of their own, so quote the person who linked. */
const summary = i => i.desc && i.desc !== i.title && el('p', { className: 'sum' }, i.found && i.kind === 'article' ? `${i.linkedBy[0]} wrote: “${i.desc}”` : i.desc);
const talk = (i, text) => link(i, '', text);

// ---------------------------------------------------------------- formats

const formats = {
  // A report from Claude. Press it to read the whole thing.
  report: (i, on) => [
    el('button', { className: 'thumb', 'aria-label': `Read ${i.title}`, onclick: () => on.read(i) }, scene(i.source + i.date), el('span', { className: 'headline' }, i.title)),
    el('p', { className: 'dek' }, i.desc), el('div', { className: 'meta' }, ['Report', i.source, plural(i.refs ?? 0, 'reference'), when(i)].join(' · '))],

  podcast: (i, on) => {
    const play = el('button', { className: 'listen', 'aria-label': `Play ${i.title}`, onclick: () => { const sound = el('audio', { controls: true, autoplay: true, src: i.audio }); play.replaceWith(sound); on.listen?.(i, sound); } }, icon('play'), 'Play');
    return [el('div', { className: 'episode' }, i.img && el('img', { src: i.img, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: e => e.target.remove() }),
      el('div', {}, el('div', { className: 'meta' }, i.source), link(i, 'name', i.title), el('div', { className: 'meta' }, [when(i), i.minutes && `${i.minutes} min`].filter(Boolean).join(' · ')))), summary(i), i.audio && play];
  },

  stack: i => [el('div', { className: 'ask-row' }, el('div', { className: 'tally' }, el('b', {}, String(i.pop ?? 0)), i.pop === 1 ? 'vote' : 'votes', el('b', { className: i.replies ? 'answered' : '' }, String(i.replies ?? 0)), i.replies === 1 ? 'answer' : 'answers'),
    el('div', {}, link(i, 'name', i.title), el('div', {}, (i.tags ?? []).map(t => el('span', { className: 'chip' }, t))), el('div', { className: 'meta' }, `${i.source} · ${i.by ?? 'someone'} asked ${when(i)}`)))],

  arena: i => [i.img ? photo(i) : el('p', { className: 'text' }, i.desc || i.title), i.img && link(i, 'name', i.title), el('div', { className: 'meta' }, [i.source, i.by, 'Are.na', when(i)].filter(Boolean).join(' / '))],

  youtube: (i, on) => [
    el('button', { className: 'thumb', 'aria-label': `Play ${i.title}`, onclick: () => on.play(i) }, el('img', { src: `https://i.ytimg.com/vi/${videoId(i)}/hqdefault.jpg`, alt: '', loading: 'lazy' }), el('span', { className: 'playbtn' }, icon('play'))),
    el('div', { className: 'under' }, avatar(i), el('div', {},
      el('button', { className: 'name', onclick: () => on.play(i) }, i.title),
      el('div', { className: 'meta' }, i.source),
      el('div', { className: 'meta' }, [i.pop !== undefined && `${short(i.pop)} views`, when(i)].filter(Boolean).join(' • '))))],

  x: i => {
    const id = i.url.split('/').pop(), body = el('div', { className: 'tweet' }, avatar(i), el('div', { className: 'col' },
      el('div', { className: 'who' }, el('b', {}, i.source), el('span', {}, `@${i.handle}`), el('span', {}, '·'), link(i, '', new Date(i.date).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }))),
      el('p', { className: 'say' }, i.title || 'A picture')), icon('x'));
    const tweet = el('div', { className: 'xpost' }, body);
    // alone: just this post. Otherwise X also shows the post it answers.
    tweet.load = alone => {
      if (tweet.querySelector('iframe')) return;
      const frame = el('iframe', { src: `https://platform.twitter.com/embed/Tweet.html?dnt=true&theme=light&hideThread=${Boolean(alone)}&id=${id}`, title: `Post by ${i.source}`, scrolling: 'no', allow: 'fullscreen', referrerPolicy: 'strict-origin-when-cross-origin' });
      embeds.set(frame, tweet); tweet.append(frame);
    };
    if (prefs.get('tweets', true)) nearby.observe(tweet);
    return [tweet];
  },

  bluesky: i => [el('div', { className: 'tweet' }, avatar(i), el('div', { className: 'col' },
    el('div', { className: 'who' }, el('b', {}, i.source), el('span', {}, `@${i.handle}`), el('span', {}, '·'), link(i, '', when(i))),
    el('p', { className: 'say' }, i.title), photo(i),
    el('div', { className: 'counts' }, [['reply', i.replies], ['repost', i.reposts], ['heart', i.pop]].filter(([, n]) => n !== undefined).map(([k, n]) => el('span', {}, icon(k), short(n))))))],

  hn: i => [el('div', { className: 'bar' }, el('b', {}, 'Y'), 'Hacker News'),
    el('div', { className: 'row' }, icon('up'), el('div', {}, link(i, 'name', i.title), el('span', { className: 'site' }, ` (${hostOf(i)})`),
      el('div', { className: 'meta' }, `${plural(i.pop ?? 0, 'point')} by ${i.by ?? 'someone'} ${when(i)} | `, talk(i, plural(i.replies ?? 0, 'comment')))))],

  lobsters: i => [el('div', { className: 'row' }, el('div', { className: 'score' }, icon('up'), String(i.pop ?? 0)), el('div', {}, link(i, 'name', i.title),
    (i.tags ?? []).map(t => el('span', { className: 'chip' }, t)), el('span', { className: 'site' }, hostOf(i)),
    el('div', { className: 'meta' }, `via ${i.by ?? 'someone'} ${when(i)} | `, talk(i, plural(i.replies ?? 0, 'comment')))))],

  arxiv: i => [el('div', { className: 'bar' }, el('b', {}, 'arXiv'), `:${i.url.split('/').pop()}`, i.platform === 'hf' && el('span', {}, plural(i.pop, 'upvote'))),
    el('div', { className: 'sheet' }, el('div', { className: 'dateline' }, `[Submitted ${new Date(i.date).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}]`),
      link(i, 'name', i.title), i.authors && el('p', { className: 'authors' }, i.authors), i.desc && el('p', { className: 'sum' }, el('b', {}, 'Abstract: '), i.desc))],

  journal: i => [el('div', { className: 'sheet' }, el('div', { className: 'journal' }, i.source), link(i, 'name', i.title), i.authors && el('p', { className: 'authors' }, i.authors),
    i.desc && el('p', { className: 'sum' }, i.desc), el('div', { className: 'meta' }, [when(i), i.url.replace('https://', '')].join(' · ')))],

  github: i => {
    const [owner, repo] = new URL(i.url).pathname.slice(1).split('/');
    return [el('div', { className: 'repo' }, icon('repo'), link(i, 'name', `${owner} / `, el('b', {}, repo)), el('span', { className: 'chip' }, 'Public')), summary(i), el('div', { className: 'meta' }, [i.lang, i.pop !== undefined && `★ ${short(i.pop)}`, when(i)].filter(Boolean).join('   '))];
  },

  substack: i => [el('div', { className: 'under' }, avatar(i), el('div', {}, el('b', {}, i.source), el('div', { className: 'meta' }, [i.authors, when(i)].filter(Boolean).join(' · ')))),
    photo(i), link(i, 'name', i.title), summary(i)],

  mastodon: i => [link(i, 'preview', i.img && el('img', { src: i.img, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' }), el('span', { className: 'meta' }, i.source), el('b', { className: 'name' }, i.title), i.desc && el('span', { className: 'sum' }, i.desc)),
    el('div', { className: 'meta' }, `${plural(i.pop, 'person', 'people')} on Mastodon shared this`)],

  claude: i => [photo(i), link(i, 'name', i.title), summary(i), el('div', { className: 'meta' }, [i.by && `by ${i.by}`, 'made with Claude', when(i)].filter(Boolean).join(' · '))],

  web: i => [photo(i), el('div', { className: 'clip' }, el('div', { className: 'site' }, avatar(i), i.found ? hostOf(i) : i.source), link(i, 'name', i.title), summary(i), el('div', { className: 'meta' }, when(i)))],
};
formats.toot = formats.bluesky;

// ---------------------------------------------------------------- the frame around every card

/** Why it's here, in one line, where other apps say "reposted by". */
function because(f) {
  if (f.liked) return `Because you liked “${f.liked}”`;
  if (f.item.kind === 'report') return null;
  if (f.item.pick?.by) return `From your search for ${f.item.pick.by}`;
  if (f.item.pick) return f.item.pick.why;
  if (f.wildcard) return 'Picked at random, in case';
  const by = (f.item.linkedBy ?? []).filter(s => s !== f.item.source);
  if (by.length) return `Shared by ${names(by)}, from your sources`;
  const p = (f.parts ?? []).filter(p => p.amount > 0.05 && ['taste', 'feel', 'topics'].includes(p.id)).sort((a, b) => b.amount - a.amount)[0];
  if (p?.id === 'feel') return p.note.some(([w, x]) => w === `from:${f.item.source}` && x > 0) ? `${f.item.source} has lifted you before` : 'Like other things you found uplifting';
  if (p?.id === 'taste' && p.note.some(([w, x]) => w === `from:${f.item.source}` && x > 0)) return `Because you liked something else from ${f.item.source}`;
  if (p?.id === 'taste') return 'Close to things you’ve liked';
  return p ? note(p, f.item) : null;
}
/** Where you add your own words. You join in there, with the account you already have. */
export function conversation(i) {
  const id = i.url.split('/').pop();
  switch (formatOf(i)) {
    case 'x': return `https://x.com/intent/post?in_reply_to=${id}`;
    case 'arxiv': return `https://www.alphaxiv.org/abs/${id}`;
    case 'substack': return /\/p\/[^/]+$/.test(i.url) ? `${i.url}/comments` : i.url;
    case 'github': return `${i.url}/issues`;
    case 'youtube': case 'bluesky': case 'toot': case 'stack': case 'arena': return i.url;
    default: return i.talk ?? (i.src?.some(s => s.startsWith('blog-')) ? `${i.url}#comments` : null);
  }
}

/** Like, Dislike, and the smaller buttons. on: { play, read, vote, keep, hide, share } */
export function actions(i, on, { hide = true, share = true } = {}) {
  const format = formatOf(i), talkAt = conversation(i), there = LABELS[format] ? ` This teaches your feed. ${LABELS[format]} isn’t told.` : '';
  const act = (name, label, text, onclick, pic = name) => el('button', { className: `act ${name}`, title: label, 'aria-label': text, onclick }, icon(pic), el('span', {}, text));
  const vote = (...a) => { const b = act(...a); b.setAttribute('aria-pressed', 'false'); return b; };
  return el('div', { className: 'acts' },
    el('div', { className: 'votes' }, vote('like', `More like this. Click twice for much more.${there}`, 'Like', () => on.vote(i, 1)), vote('no', `Less like this. Click twice for much less.${there}`, 'Dislike', () => on.vote(i, -1))),
    el('div', { className: 'votes feel' }, vote('up2', 'Uplifting: it left you calmer, or it was beautiful. Click twice for much more.', 'Uplifting', () => on.feel(i, 1)), vote('down2', 'Draining: it left you worse off, even if it was interesting. Click twice for much less.', 'Draining', () => on.feel(i, -1))),
    talkAt && el('a', { className: 'act join', href: talkAt, target: '_blank', rel: 'noopener', title: `Join the conversation on ${new URL(talkAt).hostname.replace(/^www\./, '')}` }, icon('reply'), el('span', {}, 'Join in')),
    vote('save', 'Save it', 'Save', () => on.keep(i)), share && act('share', 'Copy the link', 'Share', () => on.share(i)),
    (hide || !videoId(i)) && on.follow?.(i),
    hide && act('hide', 'Hide it without teaching your feed anything', 'Hide', () => on.hide(i)));
}
/** Just the drawing, for the page where one thing is open. */
export const drawing = (i, on) => formats[formatOf(i)](i, on);

export function drawCard(f, on) {
  const i = f.item, line = because(f), kind = f.wildcard ? 'wild' : f.liked ? 'liked' : i.pick ? 'picked' : '';
  const card = el('article', { className: 'item' }, line && el('p', { className: `because ${kind}` }, line),
    el('div', { className: `card f-${formatOf(i)}` }, formats[formatOf(i)](i, on), actions(i, on, { share: i.kind !== 'report' })));
  card.dataset.url = i.url;
  // Pressing anywhere on a card opens it, unless you pressed something of its own or are selecting text.
  card.querySelector('.card').onclick = e => { if (!e.target.closest('a, button, audio, iframe, .acts') && !String(getSelection())) location.hash = wayIn(i); };
  if (i.kind === 'article' && !i.img && !i.looked && on.look) { card.load = () => on.look(i, card); nearby.observe(card); }
  const thumb = card.querySelector('.f-youtube .thumb');
  if (thumb) preview(thumb, videoId(i));
  return card;
}
