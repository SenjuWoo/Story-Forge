# Evidence

What was run for real, and what it showed. Test suites are listed in `STATE.md`; this file records
the runs a test suite cannot stand in for.

## Real model, no key: forge and continue through AI Horde

- **When**: 2026-12-04. **Route**: the default first-run settings (writer role = AI Horde, anonymous
  key, model left on auto so the engine picks from the live community list). Nothing was
  configured by hand.
- **Driven from**: Node, calling `forgeProject` and `continueStory` from `app/js/core/` directly
  (the same functions the interface calls).
- **Input**: the premise "A night-shift locksmith is hired to open a door that was never locked.",
  genre horror, 2 characters, 2 places, 4 beats, then one continuation with the direction "The
  door opens by itself."

### Run 1 (before the fixes)

Finished in 191 s, 7 model calls. It worked end to end, and it showed three defects:

| Seen | Cause | Fix |
|------|-------|-----|
| 1 of 2 characters, 0 of 2 places | The concept JSON hit its 900-token cap and was repaired with what had arrived | The forge invents missing people and places one call each; concept, lore and outline get 1500 / 1300 / 1500 tokens |
| The opening ended on "But the door was shut" and the continuation began by repeating it | Prose cut off at the length limit was stored as it came | Prose still cut off after the automatic continuations is trimmed to its last whole sentence; an echo of the previous text is dropped from new prose |
| Token statistics stayed at 0 | AI Horde reports no usage | Usage is estimated when a provider reports none (`usage.estimated`) |

Regression tests: `tests/field.test.js`.

### Run 2 (after the fixes, commit `0581870`)

Finished in 261 s, 8 model calls, every stage `done`:

| Stage | Result | Model that answered | Time |
|-------|--------|---------------------|------|
| concept | "The Keyhole Seam" | Qwen/Qwen3.8-Flash-Next | 60 s |
| characters | 2 of 2 (protagonist aged 34, antagonist aged 61) | Qwen3.8-Flash-Next, then G4-MeroMero-26B | 44 s + 15 s |
| places | 2 of 2 | Qwen3.8-Flash-Next | 13 s + 26 s |
| outline | 4 beats | Qwen3.8-Flash-Next | 64 s |
| opening | 342 words, ends on a whole sentence | Qwen3.8-Flash-Next | 26 s |
| continue | 157 words, follows the direction, no repeated line | Qwen3.8-Flash-Next | 11 s |

Estimated usage: 15,666 prompt tokens and 6,446 completion tokens. Cost: 0.

The continuation, as stored:

> The handle turned on its own. Not a rattle, not a draft. A slow, deliberate rotation, as if a
> hand with no fingers gripped it from the other side and decided, on its own schedule, that she
> was permitted in. The door swung inward. The room beyond was wallpapered in yellow roses. A
> chair sat facing the wall. The carpet was clean. Everything was ordinary.

What this proves: a new user with no account and no key gets a complete story bible and prose
from the default route in about four minutes. What it does not prove: speed on a busy day (the
queue is shared and community-run), or the browser path, which is recorded below once run.
