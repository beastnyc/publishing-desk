---
name: idea-scout
description: Every morning at 7 AM, turn Bianca's new material into at most 5 content ideas in Publishing Desk's Ideas inbox. Ideas only, never posts.
---

# Idea scout

Run once a day at 7 AM (America/New_York). Install: copy this folder to
`~/.openclaw/skills/idea-scout` on the Mini. Settings live in the environment:
`PUBLISHING_DESK_IDEAS_KEY` (required), `PUBLISHING_DESK_URL` (default `http://127.0.0.1:5194`),
`WRITING_HOME_URL` (default `http://127.0.0.1:5193`), `SCOUT_NOTES_DIR` (the working-notes
checkout), `SCOUT_REPOS` (comma-separated repo folders under ~/Projects), `THREADS_TOKEN` (optional,
a Threads app token), `BLUESKY_TRENDING=off` to skip Bluesky.

## Steps

1. Gather: `node ~/Projects/publishing-desk/scout/scout.mjs gather`. It prints new material since
   the last run: Writing Home inbox items, changed Rabbit Hole notes, and commits. If it lists
   `problems`, carry on with what came through and mention them in the run log.
2. Also look at your own texts with Bianca since the last run, for things she said she is thinking
   about. Use her exact words when you quote her. Source label: `Texts with Margot, <date>`,
   private: true, dedupeKey: `imsg:<date>:<a few words>`.
3. Pick at most 5 things worth a post. Prefer what fits a pillar: The generalist problem,
   Building in the open, Taking back the web, Making stories. Skip anything unfinished that would
   announce a project before it is live or in public beta.
4. For each, write one idea (not the post itself):
   - `kind`: `post`, or `image` when the idea is mainly a picture.
   - `text`: the idea in one or two lines, e.g. "Carousel: five tabs I keep open, and the
     hyperfixation behind each".
   - `imageIdea`: optional, a picture she could shoot or make.
   - `pillar` (one of the four, exactly) and `destination` (instagram, threads, bluesky, tiktok,
     substack, github, or one of her sites' ids).
   - `source`: copy `label`, `url` and `private` from the material. Never drop `private: true`.
   - `dedupeKey`: copy it from the material.
5. Trending: run `node ~/Projects/publishing-desk/scout/scout.mjs trending`. It prints every
   trending topic it could reach. You judge the fit: pick at most 3 (`pick`) that genuinely connect
   to one of the four pillars, and skip the rest, even if that leaves none. `pillar` is only a
   keyword guess (empty when there is none): keep it, change it, or set it for a topic you pick.
   Keep `text` exactly as given: Meta's terms don't allow rewriting Threads trend data. Keep
   `kind: trending`, `source` and `dedupeKey`. You may add a `destination`. Add them to the same list.
6. Save the list as JSON to `/tmp/idea-scout.json` and run
   `node ~/Projects/publishing-desk/scout/scout.mjs post /tmp/idea-scout.json`. `duplicate` and
   `over limit` are fine. Anything `refused` goes in the run log.
7. Run `node ~/Projects/publishing-desk/scout/scout.mjs done`, so tomorrow starts from now.

## Rules

- Ideas only. Drafting a post still follows the Writing Home approval rule, and nothing gets posted
  without Bianca's yes.
- Never copy private material anywhere except the Ideas inbox.
- Don't text Bianca about the run unless she asks for it.
