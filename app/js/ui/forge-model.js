// Pure state for the Forge view: which stages a forge will run, their labels, and how each
// onStage event from forgeProject changes the stage list. DOM-free (tests/view-write.test.js).

/** Every stage forgeProject can report, in order, with the label the forging screen shows. */
export const FORGE_STAGES = [
  { id: 'vision', label: 'Reading the pictures', icon: 'eye' },
  { id: 'concept', label: 'Concept and world', icon: 'sparkles' },
  { id: 'characters', label: 'Characters', icon: 'users' },
  { id: 'places', label: 'Places', icon: 'map' },
  { id: 'lore', label: 'Lore', icon: 'scroll' },
  { id: 'outline', label: 'Outline', icon: 'list' },
  { id: 'opening', label: 'Opening scene', icon: 'feather' }
];

/**
 * The stage rows for a forge with these options (all `pending`).
 * @param {{ images?: number, castCount?: number, placeCount?: number, withLore?: boolean, withOutline?: boolean, withOpening?: boolean }} opts
 * @returns {{ id: string, label: string, icon: string, status: string, detail: string, started: number, ended: number, items: string[] }[]}
 */
export function stagesFor({ images = 0, castCount = 4, placeCount = 4, withLore = true, withOutline = true, withOpening = true } = {}) {
  return FORGE_STAGES.filter((s) => {
    if (s.id === 'vision') return images > 0;
    if (s.id === 'characters') return castCount > 0;
    if (s.id === 'places') return placeCount > 0;
    if (s.id === 'lore') return withLore;
    if (s.id === 'outline') return withOutline;
    if (s.id === 'opening') return withOpening;
    return true;
  }).map((s) => ({ ...s, status: 'pending', detail: '', started: 0, ended: 0, items: [] }));
}

/**
 * Apply one onStage event to the stage rows (returns a new array; rows are copied when they
 * change). Unknown stages are appended, so an engine that reports a new stage still shows it.
 * @param {object[]} stages
 * @param {{ stage: string, status: string, detail?: string, entry?: object }} ev
 * @param {number} [now]
 * @returns {object[]}
 */
export function applyStageEvent(stages, ev, now = Date.now()) {
  if (!ev || !ev.stage) return stages;
  let list = stages.slice();
  let i = list.findIndex((s) => s.id === ev.stage);
  if (i < 0) {
    const known = FORGE_STAGES.find((s) => s.id === ev.stage);
    list.push({ id: ev.stage, label: known ? known.label : ev.stage, icon: known ? known.icon : 'dot', status: 'pending', detail: '', started: 0, ended: 0, items: [] });
    i = list.length - 1;
  }
  const row = { ...list[i], items: list[i].items.slice() };
  const detail = String(ev.detail ?? '').trim();
  switch (ev.status) {
    case 'start':
      row.status = 'running';
      row.started = now;
      row.detail = '';
      break;
    case 'progress':
      if (row.status !== 'running') { row.status = 'running'; row.started = row.started || now; }
      if (detail) row.detail = detail;
      if (ev.entry && ev.entry.name) row.items.push(ev.entry.name);
      break;
    case 'done':
      row.status = 'done';
      row.ended = now;
      if (detail) row.detail = detail;
      break;
    case 'failed':
      row.status = 'failed';
      row.ended = now;
      row.detail = detail || 'This stage failed';
      break;
    case 'skipped':
      row.status = 'skipped';
      row.ended = now;
      row.detail = detail || 'Skipped';
      break;
    default:
      return stages;
  }
  list[i] = row;
  return list;
}

/**
 * Overall progress 0..1: finished stages (done, failed, skipped) over all stages.
 * @param {object[]} stages
 * @returns {number}
 */
export function forgeProgress(stages) {
  if (!stages || !stages.length) return 0;
  const fin = stages.filter((s) => s.status === 'done' || s.status === 'failed' || s.status === 'skipped').length;
  return fin / stages.length;
}

/**
 * The running stage, or null.
 * @param {object[]} stages
 * @returns {object|null}
 */
export function runningStage(stages) {
  return (stages || []).find((s) => s.status === 'running') || null;
}

/**
 * The last `max` characters of streamed text, starting at a word, for the live detail line.
 * @param {string} text
 * @param {number} [max]
 * @returns {string}
 */
export function streamTail(text, max = 220) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(t.length - max);
  const w = cut.indexOf(' ');
  return `…${w >= 0 && w < 40 ? cut.slice(w + 1) : cut}`;
}

/**
 * Clamp a count option (cast, places, beats) into its range; NaN gives the fallback.
 * @param {any} v
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
export function clampCount(v, min, max, fallback) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}
