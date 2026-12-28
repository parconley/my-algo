# My Algo

A feed you own. It blends videos, podcasts, papers, blogs and social posts, ranked by rules you can see and change. It runs on your computer, with no account, no key, no tracking and no dependencies.

It has three sections:

- **For you.** One feed. Everything keeps the look of the site it came from, and opens inside the app with its full text and the comments about it. Like and Dislike teach it, and clicking twice makes a vote count three times. A second pair of buttons, Uplifting and Draining, teaches it how things leave you, so a gripping video that wears you out doesn’t win.
- **Sources.** Everything the feed draws from.
- **Algo.** How it decides, as an essay you can play with. The toys run the real ranking code on your own feed.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```
git clone https://github.com/parconley/my-algo.git
cd my-algo
npm start
```

Open http://localhost:4747. The first gather takes about 15 seconds. You start with a few example sources, so the next step is to make it yours.

## Talk to an AI while you use it

This is the most important part. My Algo has almost no settings screens on purpose. You run it next to an AI coding assistant and say what you want, and the assistant changes your sources, your ranking or the app itself.

1. Install [Claude Code](https://claude.com/claude-code), or another assistant that can read files and run commands.
2. Open it in this folder and keep it open beside the feed.
3. Talk to it whenever something in the feed is wrong, missing or annoying.

Things to say on the first day:

- "Here are my YouTube subscriptions." Then paste the page, or give it your Google Takeout file.
- "I'm into marine biology, chess and old maps. Set up my feed around that."
- "Follow this blog and this podcast."

And from then on:

- "Too much news. Turn it down."
- "Why am I seeing this?"
- "Write me a report on sleep research every week."
- "Gather everything by and about Jane Goodall."
- "Make the text bigger." It's your copy, so the app can change too.

[`CLAUDE.md`](CLAUDE.md) tells the assistant how everything works. Claude Code reads it by itself. With another assistant, ask it to read that file first. What you tell an assistant goes to the company that runs it.

Inside the app you only need a few buttons: Like, Dislike, Uplifting, Draining, Save, Hide and Unfollow. If you'd rather not use an AI, these commands do the basics:

```
npm run sources                                  # list them
npm run sources -- types                         # everything you can add
npm run sources -- add podcast "Dwarkesh Podcast"
npm run sources -- import subscriptions.csv      # YouTube, from Google Takeout, or an OPML file
npm run sources -- remove <id>
```

## Sources

Every source is the same thing: a standing question that returns items, `{ id, type, name, query }`.

| Group | Types |
|---|---|
| Watch | YouTube channels, Letterboxd diaries |
| Listen | Podcasts |
| Read | Magazines, newsletters, blogs, news: anything with a feed. Journals by name, through Crossref |
| Study | arXiv, Europe PMC, Hugging Face papers, GitHub |
| Forums | Hacker News, Lobsters, Stack Exchange, LessWrong and other forums with a feed |
| Posts | Bluesky, Mastodon, Are.na, an X list |
| Asked of Claude | Finds, reports, people |

The last group needs Claude Code and counts toward your Claude usage. **Finds** are about a dozen things chosen for you. A **report** answers a question with references. A **person** gathers everything by and about someone. Claude gets web search and nothing else, and every link is opened before you see it.

```
npm run sources -- add claude-report "Sleep" "What did sleep research find lately?" week
npm run ask                # answer whatever is due
npm run daily on 08:30     # every morning (Windows; prints a crontab line elsewhere)
```

X charges programs to read lists, so an X list has to be read in your own browser and handed over with `npm run sources -- fill`. Reddit ended its feeds in November 2026 and no longer gives out new keys, so subreddits can’t be followed here.

## Discovery without anyone's private data

Every post you follow links to other things. My Algo reads those links as recommendations, so an essay two of your favorite writers both linked to rises. A few random picks cover what your sources would never mention.

Video summaries are optional. YouTube doesn't give transcripts to other apps, but Google's Gemini may watch public videos. Create a free key at aistudio.google.com/apikey and save it in `data/gemini-key.txt` (never in a chat), and each video or podcast episode you open gets a short summary with times you can press. Google then sees which ones you open (a podcast's recording is sent to it and deleted afterwards), and on the free plan may use that to improve its products. Without the file, nothing is sent.

It learns only from your votes (Like, Dislike, Uplifting, Draining), never from clicks or watch time. It does remember which cards it has shown you, only so that For you is new each time you load it. Those are listed under Sources, Shown before. Your data stays in `data/`, which Git ignores. Pictures, videos and X posts load from the sites that host them, so those sites can see that you looked. When you open an article, its address is looked up on Hacker News to find a discussion.

## Where things are

| File | Job |
|---|---|
| `public/algo.js` | The whole ranking algorithm, with comments. Start here. |
| `public/explore.js` | The Algo page |
| `public/cards.js`, `cards.css` | How each platform's items look |
| `public/app.js`, `ui.js`, `style.css` | The page |
| `src/sources.js` | Every kind of source. Add a platform here. |
| `src/gather.js`, `parse.js`, `get.js` | Fetching and reading feeds, and finding the links inside them |
| `src/read.js` | Opening one thing: its text and the comments |
| `src/scout.js`, `daily.js` | The sources Claude answers, and the morning run |
| `src/feed.js` | Which items each page asks for |
| `server.js` | A small server that only this computer can reach |

Run `npm test` before sending a change.

## Related projects

- [MySky](https://blueskymap.org/item/mysky): an adjustable ranking pipeline for Bluesky
- [arxiv-sanity-lite](https://github.com/karpathy/arxiv-sanity-lite): paper recommendations using a similar word-weighting method
- [Tournesol](https://tournesol.app): people compare videos to build shared YouTube recommendations

The Algo page is inspired by [Explorable Explanations](https://explorabl.es). My Algo isn't affiliated with any platform it reads from.

## License

MIT
