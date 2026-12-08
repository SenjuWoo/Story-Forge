// Sampler parameters beyond the OpenAI basics (0.5.0, SillyTavern parity): what each one is called
// in a SillyTavern preset, the request field(s) local servers read it under, its neutral value,
// and which providers take it. DOM-free; read by llm.js (request body), cards-lore.js and
// st-import.js (imports) and the Presets sampler editor (ui/presets-data.js).
//
// Local OpenAI-compatible servers (llama.cpp, KoboldCpp, text-generation-webui, TabbyAPI, LM
// Studio, Ollama) ignore fields they do not know, so a parameter is sent under every name the
// common servers use. OpenRouter takes only `top_a` of these; AI Horde's OpenAI endpoint none.
// A parameter is sent only when the preset sets it: nothing changes for presets that do not.

/**
 * Extended sampler parameters. `st`: SillyTavern preset field names (text-completion first);
 * `send`: request fields for local servers; `neutral`: the value that means "off" (an imported
 * neutral value is not kept); `openrouter`: OpenRouter takes it.
 */
export const EXTENDED_SAMPLERS = Object.freeze([
  { key: 'typical_p', st: ['typical_p', 'typical'], send: ['typical_p'], neutral: 1 },
  { key: 'top_a', st: ['top_a'], send: ['top_a'], neutral: 0, openrouter: true },
  { key: 'tfs', st: ['tfs'], send: ['tfs', 'tfs_z'], neutral: 1 },
  { key: 'epsilon_cutoff', st: ['epsilon_cutoff'], send: ['epsilon_cutoff'], neutral: 0 },
  { key: 'eta_cutoff', st: ['eta_cutoff'], send: ['eta_cutoff'], neutral: 0 },
  { key: 'mirostat_mode', st: ['mirostat_mode'], send: ['mirostat_mode', 'mirostat'], neutral: 0 },
  { key: 'mirostat_tau', st: ['mirostat_tau'], send: ['mirostat_tau'], neutral: null, needs: 'mirostat_mode' },
  { key: 'mirostat_eta', st: ['mirostat_eta'], send: ['mirostat_eta'], neutral: null, needs: 'mirostat_mode' },
  { key: 'dry_multiplier', st: ['dry_multiplier'], send: ['dry_multiplier'], neutral: 0 },
  { key: 'dry_base', st: ['dry_base'], send: ['dry_base'], neutral: null, needs: 'dry_multiplier' },
  { key: 'dry_allowed_length', st: ['dry_allowed_length'], send: ['dry_allowed_length'], neutral: null, needs: 'dry_multiplier' },
  { key: 'dry_penalty_last_n', st: ['dry_penalty_last_n'], send: ['dry_penalty_last_n'], neutral: null, needs: 'dry_multiplier' },
  { key: 'dry_sequence_breakers', st: ['dry_sequence_breakers'], send: ['dry_sequence_breakers'], neutral: null, needs: 'dry_multiplier', list: true },
  { key: 'xtc_probability', st: ['xtc_probability'], send: ['xtc_probability'], neutral: 0 },
  { key: 'xtc_threshold', st: ['xtc_threshold'], send: ['xtc_threshold'], neutral: null, needs: 'xtc_probability' },
  { key: 'smoothing_factor', st: ['smoothing_factor'], send: ['smoothing_factor'], neutral: 0 },
  { key: 'smoothing_curve', st: ['smoothing_curve'], send: ['smoothing_curve'], neutral: null, needs: 'smoothing_factor' },
  { key: 'repetition_penalty_range', st: ['rep_pen_range', 'repetition_penalty_range'], send: ['repetition_penalty_range', 'repeat_last_n', 'rep_pen_range'], neutral: 0 },
  { key: 'rep_pen_slope', st: ['rep_pen_slope'], send: ['rep_pen_slope'], neutral: null, needs: 'repetition_penalty_range' },
  { key: 'nsigma', st: ['nsigma', 'top_n_sigma'], send: ['top_n_sigma', 'nsigma'], neutral: 0 },
  { key: 'min_temp', st: ['min_temp', 'dynatemp_low'], send: [], neutral: null, needs: 'dynatemp' },
  { key: 'max_temp', st: ['max_temp', 'dynatemp_high'], send: [], neutral: null, needs: 'dynatemp' },
  { key: 'dynatemp_exponent', st: ['dynatemp_exponent'], send: [], neutral: null, needs: 'dynatemp' },
  { key: 'banned_strings', st: ['banned_tokens', 'banned_strings'], send: ['banned_strings', 'banned_tokens'], neutral: null, list: true },
  { key: 'sampler_priority', st: ['sampler_priority'], send: ['sampler_priority'], neutral: null, list: true }
]);

/** Every extended key, for quick membership tests. */
export const EXTENDED_KEYS = Object.freeze(EXTENDED_SAMPLERS.map((p) => p.key).concat(['dynatemp']));

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * A SillyTavern list value as an array of strings: an array, a JSON array in a string (how
 * SillyTavern stores DRY sequence breakers), or one item per line (banned tokens).
 * @param {unknown} v
 * @returns {string[]|null}
 */
export function stList(v) {
  if (Array.isArray(v)) return v.map((x) => String(x)).filter((x) => x !== '');
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = v.trim();
  if (t.startsWith('[')) {
    try {
      const a = JSON.parse(t);
      if (Array.isArray(a)) return a.map((x) => String(x)).filter((x) => x !== '');
    } catch { /* not JSON: lines below */ }
  }
  return t.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
}

/**
 * The extended sampler values a SillyTavern preset carries (text- or chat-completion), keyed by
 * Story Forge's names. Neutral values ("off") are left out; a dependent value (DRY base without a
 * DRY multiplier) only with its switch. Pure.
 * @param {object} j preset JSON
 * @returns {object}
 */
export function extendedFromSillyTavern(j) {
  const out = {};
  if (!j || typeof j !== 'object') return out;
  const pick = (names) => {
    for (const n of names) if (j[n] !== undefined && j[n] !== null && j[n] !== '') return j[n];
    return undefined;
  };
  if (j.dynatemp === true || j.dynamic_temperature === true) out.dynatemp = true;
  for (const p of EXTENDED_SAMPLERS) {
    const raw = pick(p.st);
    if (raw === undefined) continue;
    if (p.list) {
      const list = stList(raw);
      if (list && list.length) out[p.key] = list;
      continue;
    }
    const v = typeof raw === 'string' ? Number(raw) : raw;
    if (!isNum(v)) continue;
    if (p.neutral !== null && v === p.neutral) continue;
    out[p.key] = v;
  }
  // Dependent values are only meaningful with their switch on.
  for (const p of EXTENDED_SAMPLERS) {
    if (p.needs && out[p.key] !== undefined && !out[p.needs]) delete out[p.key];
  }
  return out;
}

/**
 * Add the extended sampler fields of `params` to a request body for this provider kind. Local
 * and custom OpenAI-compatible servers get every set field under all its names; OpenRouter only
 * the ones it documents; AI Horde none. Dynamic temperature becomes the text-generation-webui
 * fields plus llama.cpp/KoboldCpp's centre-and-range form (temperature = centre when it is on).
 * Mutates and returns `body`.
 * @param {object} body
 * @param {object} params
 * @param {string} kind provider kind (openai | openrouter | horde | mock)
 * @returns {object}
 */
export function applyExtendedSamplers(body, params, kind) {
  if (!params || typeof params !== 'object' || kind === 'horde') return body;
  const local = kind === 'openai' || kind === 'mock';
  for (const p of EXTENDED_SAMPLERS) {
    const v = params[p.key];
    if (v === undefined || v === null || !p.send.length) continue;
    if (!(local || (kind === 'openrouter' && p.openrouter))) continue;
    if (p.needs && !params[p.needs]) continue;
    if (p.list ? !(Array.isArray(v) && v.length) : !isNum(v)) continue;
    for (const name of p.send) body[name] = v;
  }
  if (local && params.dynatemp === true && isNum(params.min_temp) && isNum(params.max_temp)) {
    const lo = Math.min(params.min_temp, params.max_temp);
    const hi = Math.max(params.min_temp, params.max_temp);
    const exp = isNum(params.dynatemp_exponent) ? params.dynatemp_exponent : 1;
    Object.assign(body, {
      dynamic_temperature: true, dynatemp_low: lo, dynatemp_high: hi, dynatemp_exponent: exp,
      dynatemp_range: (hi - lo) / 2, temperature: (hi + lo) / 2
    });
  }
  return body;
}
