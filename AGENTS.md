# Working on Story Forge

- Read `STATE.md` first, then `PLAN.md`. `docs/SPEC.md` is the contract; `docs/API.md` and
  `docs/UI.md` are the references for the engine and the component kit.
- One source tree, local Git, a tag per release. Version lives in `app/js/version.js`
  (`package.json` must match).
- No runtime dependencies, no build step, no CDN, no bundled model ids as requirements.
- `app/js/core/` is DOM-free and tested with `node --test tests/`. UI never builds prompts.
- Prompt text lives in `app/js/data/`. Code imports it and never copies it. Every built-in
  directive stays user-editable; built-in adult presets keep the adults-only line.
- Keys never reach projects, exports, the disk library or logs.
- Gates before calling anything done: `node --test tests/`,
  `python -I -m unittest discover -s tests/server -p "test_*.py"`, `python tests/e2e/smoke.py`.
- Update `STATE.md` at every milestone and `CHANGELOG.md` with every user-visible change.
- A lesson for the next maintainer goes in `lessons/` as one file per finding.
