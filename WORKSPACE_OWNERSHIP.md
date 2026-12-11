# Workspace ownership

- Project root: `.` (this file's directory; one owner shared by every agent).
- Active source: `.` (version in `app/js/version.js`, mirrored in `package.json`).
- Versioning: one source tree under Git at the project root, a tag per release (local Git works offline; GitHub only when publication is asked for). No version-copy folders; a project already in snapshot folders keeps only its active and previous folder.
- Repository: https://github.com/SenjuWoo/Story-Forge (public, MIT), branch `main`. Owner: SenjuWoo.
- Publication intent: published on the owner's request (2026-12-04). New work still stays local until a push or release is asked for.
- Explicit GitHub publication: public and MIT for original work by default, subject to rights/platform terms; preserve existing licences. Generic publication uses the appropriate destination (Nexus for Skyrim); do not create duplicate source hosting for mods needing no compilation.
- Existing-repository maintenance: preserve its remote/visibility and follow the requested update, documentation, push and release scope.
- Read-only inputs: the supplied prompt and preset reference folders (inspiration only; nothing is copied from them).
- User data: `library/` and `logs/` are git-ignored and never part of a release.
- Release staging: the product is `app/`, `server/`, `StoryForge.cmd`, `README.md`, `LICENSE`, `VERSION`, built by `tools/build_release.py` from tracked files; ownership notes, STATE/PLAN, tests, lesson-inbox, logs and the library stay out of a release archive.
- Recovery: read STATE.md and version/build/run metadata before continuing; keep one last known-good artifact (the previous release) and prune older release archives, snapshots and backups (bundle `TOOLS/prune_backups.py`).
