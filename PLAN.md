# PLAN - Story Forge

Goal: a free, local-first, unrestricted story engine (prose, roleplay, visual novel, manga, living
world) that turns an idea or a picture into a story, with Sudowrite-class writing tools, living
images and an OLED-first interface. Contract: `docs/SPEC.md`. Policy choices: `DECISIONS.md`.

Live rows only. Completed rows leave at their release: `git log -- PLAN.md`, `CHANGELOG.md`.

| ID | Task | Status | Depends on | Verify | Evidence |
|----|------|--------|------------|--------|----------|
| T64 | Real runs of the second opinion: Backroom half done (6/6 verdicts, `docs/EVIDENCE.md`); the Hermes vision half is T66 | partial | T61 | file:docs/EVIDENCE.md | Backroom half @ 0f119f7; vision half NOT RUN (shared GPU) |
| T66 | Picture reader on the look check through Hermes Vision: a portrait against the same character's sprite and against two other people; verdicts, timings and quotes in `docs/EVIDENCE.md`; fix any defect at its cause with a test; then close T64 and re-score QUALITY.md "Works as asked". Needs the 16 GB card free (no game or other model loaded; check RAM/VRAM first) | pending | T64 | cmd:python server/storyforge.py verify --json ; file:docs/EVIDENCE.md has a T66 section with 3 verdicts | - |
| T68 | Seen once while capturing the 0.6.0 README shots: the first two page loads in a fresh headless Edge showed "A file of the app could not be loaded (js/ui/main.js)"; seven later fresh loads (Network events watched) had no failed request. Suspect a burst of module requests against the server's default listen backlog (`request_queue_size` 5 in `StoryForgeServer`). Reproduce with a fresh-profile loop, then fix at the cause with a server test | pending | - | a fresh-profile load loop with no `Network.loadingFailed` ; cmd:python server/storyforge.py verify | - |
| T67 | Owner's call: `artifacts/backups/library-pre-0.5.0.zip` (61 MB, git-ignored) was taken before 0.5.0 touched the library; 0.5.0 and 0.5.1 have run on it since. Delete it or move it to the backup drive | pending | - | owner's word, then `du -sh artifacts` | - |

## Assumptions

- Users on the anonymous route accept slow, short generations; the engine chains short calls.
- A picture service without background removal gives framed busts; SwarmUI gives cut-outs.
- Browser: any current Chromium or Firefox. WebGL2 is used for living images with a 2D fallback.

## Risks

- Free community models produce weak JSON: mitigated by repair, coercion, retry and per-item calls.
- Anonymous endpoints change or rate-limit: providers are data, the model list is fetched live,
  and every failure names the next route (OpenRouter key, local server, offline demo).
- Local picture servers differ by version: every route has a recorded real run or is listed as
  not run in `docs/EVIDENCE.md`.
