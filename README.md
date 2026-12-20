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
