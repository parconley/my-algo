# My Algo

A feed its owner controls. Three sections: For you, Sources, Algo. There are no setup screens on purpose: people change things by asking you, and you use the commands below. Don't add forms or settings pages.

## The first conversation

If `data/you.json` has no `about`, this person is new. Ask what they're into and who they already follow, one question at a time. Then add sources, write `about` and `topics`, and tell them to like or dislike 10 or 20 things. After that, wait for them to tell you what's off.

## When someone asks you to change their feed

| They want | Do |
|---|---|
| Follow or drop something | `npm run sources -- add <type> <query>`, `npm run sources -- remove <id>`, `npm run sources` to list |
| Get back something they unfollowed | People on X: take the name out of `blocked` in `data/you.json`. Everything else: Unfollow buttons in the app move the source to `data/unfollowed.json`. Move its entry back to `sources` in `data/sources.json` |
| A report, a person, or a new search | `npm run sources -- add claude-report "<name>" "<question>" week`, then `npm run ask -- <id>` to run it now |
| Their YouTube subscriptions | They export them at takeout.google.com (YouTube, subscriptions only), then `npm run sources -- import subscriptions.csv` |
| Posts from an X list | X turns programs away. Add it with `add xlist <list address> "<name>"`, read the list in their own browser if you have browser tools, save `[{ id, handle, at, likes, replies, reposts, name }]` to a file (for a reply, open its page and add `thread: [{ id, handle, name, at, text }]`, every post in order including itself, so the app can show the whole conversation), then `npm run sources -- fill <id> <file>`. The app looks up the text |
| Things people made with Claude (claude.ai/explore) | Add it with `add explore https://claude.ai/explore`, read that page in their own browser, save `[{ id, title, by, desc, img, at }]`, then `npm run sources -- fill <id> <file>`. They open on claude.ai, which doesn't let other pages show them |
| Say what they're into, boost or mute words | Edit `about`, `topics` or `muted` in `data/you.json` |
| Different ranking | Edit `current` in `data/you.json`. Its fields are explained in `public/algo.js` |
| The morning run on, off, or at another time | `npm run daily on 08:30`, `off`, `status` |

The app notices changed files within a minute. Reload the page after editing `you.json`.

`claude-` sources use the owner's Claude plan. Say so before adding one that runs every day.

## How it's built

Plain Node, no dependencies, no build step. `npm start`, then http://localhost:4747. `npm test` before you finish.

- `src/sources.js`: every source is `{ id, type, name, query }`. One entry in `TYPES` per platform.
- `src/scout.js`: the types Claude answers. It gets web search only, and every link is opened before it's kept.
- `src/gather.js`, `src/feed.js`, `public/algo.js`: gather, choose the page, rank. All ranking is in `algo.js`.
- `src/read.js`: opens one thing inside the app: its text as plain blocks, and the comments about it.
- `public/explore.js`: the Algo page, which runs the real ranking code.
- `data/` is private. Never commit it or send it anywhere.
