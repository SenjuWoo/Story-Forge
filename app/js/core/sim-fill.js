// Filling a world before it starts (SPEC 6.27): a story with too few people or places gets a cast
// and places forged from its premise instead of an empty world. DOM-free.

const live = (p, type) => (p.codex || []).filter((e) => e && e.type === type && e.enabled !== false);
const key = (s) => String(s || '').trim().toLowerCase();

/** What a world still needs: { chars, places } counts to forge (0 when it has enough). */
export function castNeed(project, { cast = 6, places = 5 } = {}) {
  const c = live(project, 'character').length;
  const l = live(project, 'location').length;
  if (c >= 2 && l >= 1) return { chars: 0, places: 0 };
  return { chars: c >= 2 ? 0 : Math.max(2, cast - c), places: l >= 1 ? 0 : places };
}

/** The line the forge builds from: the premise, else the title. */
export function worldPrompt(project, scale = 'town') {
  const base = String((project && (project.premise || project.title)) || '').trim();
  return base ? `${base} (a ${scale} to simulate: a large cast with jobs, rivalries and secrets, and the places they move between)` : '';
}

/**
 * Copy a forged project's codex into an existing one. Names already present are skipped; ids are
 * kept, so the forged relations and homes still point at the right entries.
 * @returns {number} entries added
 */
export function mergeForged(project, forged) {
  if (!project || !forged) return 0;
  if (!Array.isArray(project.codex)) project.codex = [];
  const have = new Set(project.codex.map((e) => `${e.type}:${key(e.name)}`));
  let n = 0;
  for (const e of forged.codex || []) {
    if (!e || !e.name) continue;
    const k = `${e.type}:${key(e.name)}`;
    if (have.has(k)) continue;
    have.add(k);
    project.codex.push(e);
    n++;
  }
  return n;
}
