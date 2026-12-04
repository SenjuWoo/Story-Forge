# Updating Story Forge

Story Forge runs from its own folder; nothing is installed elsewhere. Your stories are in the
library folder (`library/` next to the app unless you start with `--library PATH` or set
`STORYFORGE_LIBRARY`). Neither way of updating touches it: `library/` and `logs/` are not part of
the repository or of a release archive.

Stop the server first (Ctrl+C in its window), update, then start it again and run `doctor`.

## From a Git checkout

```
git pull --ff-only
python server/storyforge.py doctor
```

To go back to a release: `git checkout v<version>` (for example `git checkout v0.1.0`), and
`git checkout main` to return.

## From a release archive

1. Download `StoryForge-<version>.zip` (and `SHA256SUMS` and `manifest.json` if you want to check
   it) from <https://github.com/SenjuWoo/Story-Forge/releases>.
2. Unpack it and copy the contents of its `StoryForge-<version>/` folder over your Story Forge
   folder, replacing files. Your `library/` folder stays as it is.
3. Run `StoryForge.cmd`, or `python server/storyforge.py doctor`. If the doctor reports
   `app/js/version.js says X but the server is Y`, the copy was partial: copy the whole folder
   again.

Keep the previous archive until the new version works; to roll back, copy it over the folder the
same way. Files that a newer version added and an older one does not know are ignored.

## Rolling back a story

- Every save keeps the previous version of the document beside it:
  `library/<collection>/<id>.json.bak`. To undo the last save of a story, stop the server, rename
  the `.bak` file to `<id>.json` (keep a copy of the current file if you want it), and start
  again.
- Deleted documents are moved, not erased: `library/.trash/<collection>-<id>-<UTC time>.json`
  (with its `.bak` beside it). Move one back into `library/<collection>/` as `<id>.json` to
  restore it.
- For a full backup, copy the library folder, or export a story or the whole library from Home in
  the app (project JSON), which you can import again later.

## Checking an update

```
python server/storyforge.py doctor --json        # health.ok, problems grouped with their fix
python server/storyforge.py verify --quick       # in a Git checkout: the engine and server tests
python tools/build_release.py --check StoryForge-<version>.zip   # in a checkout: validates a downloaded archive
```
