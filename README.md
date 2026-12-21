# Publishing Desk

Weekly content publishing board for Bianca East: one anchor piece a week, its cuts for each platform, and an approval gate before anything is marked posted.

Spec: https://claude.ai/artifact/FgBm73cTLKRSajNixRXY1g

## Ideas key

Margot adds ideas with `POST /api/ideas` and the header `Authorization: Bearer <key>`.
Set the key on the Mini with the `PUBLISHING_DESK_IDEAS_KEY` environment variable.
If it isn't set, nobody can add ideas (the endpoint answers 503).

## Margot's idea scout

`scout/scout.mjs` gathers new material (Writing Home inbox, changed Rabbit Hole notes, commits) and
posts the ideas Margot writes from it. Her instructions: `margot/idea-scout/SKILL.md` (runs daily at 7 AM).

## Automatic posting

Every minute the server publishes approved posts whose scheduled time has come. Right before posting it checks again that the text matches what you approved, and if it doesn't, nothing is sent. A post more than 6 hours late (for example because the Mini was asleep) waits for you instead of going out. If a post fails, it goes back to Approved, comes off the calendar, and shows the error.

A channel posts on its own only when its sign-in is set in the launchd plist's `EnvironmentVariables`:

| Channel | Variables |
|---|---|
| Threads | `THREADS_PUBLISH_TOKEN`: a long-lived token from a Meta developer app with you as its Threads tester, with `threads_basic` and `threads_content_publish`. Long-lived tokens last 60 days, so refresh it before then |
| Bluesky | `BLUESKY_HANDLE` (e.g. `biancaeast.com`), `BLUESKY_APP_PASSWORD` (Bluesky → Settings → Privacy and security → App passwords) |

Every other channel keeps working by hand: Copy, then paste the posted link.
