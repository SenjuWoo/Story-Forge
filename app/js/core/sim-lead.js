// Living world 0.4.0: the leader's orders. In the role "lead" you govern by directives instead of
// divine powers: CEO of a company, mayor of a town or city, ruler of a country or the world, head
// of a house (titles in data/simrules.js LEAD_TITLES). Directives are data rows
// (data/simlead.js LEAD_DIRECTIVES) applied through the same machinery as world events: effects on
// the company, crowds, factions, stances and people's needs (sim-society.js applyEffects), a
// `user` event in the feed, memories for everyone who hears it, and the people's opinion of you
// and your approval rating (sim-approval.js). A few rows do more (hire, fire, launch, raise
// money, buy a rival, one-on-ones, investigations, house meetings).
//
//   leadOptions(project)                         the directives available now, with their choices
//   leadAct(ctx, project, directive, { signal, onEvent })
//       directive: { id, targetId?, option?, text? }, or { text } / a string for free words: one
//       small `sim.directive` call maps them to the nearest directive when a model is available
//       (mode 'llm'), the keyword table (LEAD_KEYWORDS) when not or when the call fails
//   interpretDirective(project, text)            the keyword mapping on its own (no model)
//   leadView(project)                            approval, trend, goal, supporters, critics, company
// Orders need the role "lead" (SimError('not_allowed') otherwise). Every random draw is the world's.

import { clamp, createRng } from './util.js';
import { newEntry } from './schema.js';
import { NEWCOMER } from '../data/simrules.js';
import { LEAD, LEAD_DIRECTIVES, LEAD_KEYWORDS, LEAD_OPTION_WORDS, LEAD_REACTIONS, LEAD_MEET, LEAD_INVESTIGATE, COMPANY } from '../data/simlead.js';
import { addMemory } from './sim-memory.js';
import { clip, resolveEntry, namedIn, hasWord } from './sim-names.js';
import { SimError, buildWorld, nameOf, placeOf, makeEvent, fillLine, locationInText } from './sim-world.js';
import { callModel, worldLine } from './sim-director.js';
import { initAgent, seedRelations } from './sim-agents.js';
import { applyEffects, factionOfChar, rememberWithin, stanceOf } from './sim-society.js';
import { isWithin, ancestors } from './sim-places.js';
import { scaleOf } from './sim-scale.js';
import { worldContext, simTime } from './sim.js';
import { ensureCompany, addCompany, launchProduct, money, companyView } from './sim-company.js';
import { ensureLead, rulerFaction, leadTitle, opinionOf, shiftOpinion, noteApproval, approvalTrend } from './sim-approval.js';
import { genName } from './demo-json.js';

const finite = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const round1 = (v) => Math.round(v * 10) / 10;
const norm = (v) => String(v || '').trim().toLowerCase().replace(/[\s-]+/g, '');
const INVESTOR_RE = /\b(invest\w*|capital|fund|venture|board|bank)\b/i;

/** Every directive id there is (any scale). */
export const LEAD_IDS = LEAD_DIRECTIVES.map((r) => r.id);

function needSim(project) {
  if (!project || !project.sim) throw new SimError('no_sim', 'Start the living world first');
  return project.sim;
}

/** Throw SimError('not_allowed') unless you are in charge of this world. */
export function requireLead(sim, what = 'That') {
  if (sim.role !== 'lead') throw new SimError('not_allowed', `${what} needs you in charge. Switch your part to "${leadTitle(sim.scale)}" first.`);
}

const nameFor = (row, scale) => (row.names && row.names[scale]) || row.name;
const linesFor = (row, scale) => (row.linesBy && row.linesBy[scale]) || row.lines || [];

function living(w, sim) {
  return w.chars.map((c) => c.id).filter((id) => sim.agents[id] && !sim.agents[id].dead);
}

function memberIds(w, sim, fid) {
  return living(w, sim).filter((id) => factionOfChar(w, w.charById.get(id)) === fid);
}

function departments(w, sim) {
  return w.factions.filter((f) => memberIds(w, sim, f.id).length > 0);
}

function rivals(w, sim) {
  return w.factions.filter((f) => memberIds(w, sim, f.id).length === 0 && !(sim.factions && sim.factions[f.id] && sim.factions[f.id].acquired));
}

function rulerOf(w, sim) {
  const id = sim.lead ? sim.lead.factionId : rulerFaction(w, sim);
  return id && sim.factions && sim.factions[id] ? id : null;
}

function otherFactions(w, sim) {
  const ruler = rulerOf(w, sim);
  return w.factions.filter((f) => f.id !== ruler && sim.factions && sim.factions[f.id]);
}

function atWar(sim, a, b) {
  const s = a && b && sim.factions && sim.factions[a] ? stanceOf(sim, a, b) : null;
  return !!(s && s.war);
}

/** Choices for a directive's target ([{ id, name }]) or null when it takes none. */
function choicesFor(row, w, sim) {
  const ruler = rulerOf(w, sim);
  const list = (arr) => arr.map((x) => ({ id: x.id, name: x.name }));
  switch (row.target) {
    case 'person': return living(w, sim).map((id) => ({ id, name: nameOf(w, id) }));
    case 'department': return list(departments(w, sim));
    case 'rival': return list(rivals(w, sim));
    case 'faction': {
      let fs = otherFactions(w, sim);
      if (row.id === 'war') fs = fs.filter((f) => !atWar(sim, ruler, f.id));
      if (row.id === 'peace') fs = fs.filter((f) => atWar(sim, ruler, f.id));
      return list(fs);
    }
    case 'place': return w.locs.map((l) => ({ id: l.id, name: l.name }));
    default: return null;
  }
}

/** Why a directive cannot be given now ('' when it can). */
function unavailable(row, w, sim, choices) {
  const ruler = rulerOf(w, sim);
  switch (row.requires) {
    case 'departments': if (!departments(w, sim).length) return 'There are no departments.'; break;
    case 'rivals': if (!rivals(w, sim).length) return 'There is no rival to go after.'; break;
    case 'factions': if (!otherFactions(w, sim).length) return 'There is no other faction.'; break;
    case 'ruler': if (!ruler || !otherFactions(w, sim).length) return 'You need a faction of your own and another to deal with.'; break;
    case 'war': if (!ruler || !otherFactions(w, sim).some((f) => atWar(sim, ruler, f.id))) return 'You are not at war.'; break;
    case 'offer': if (!(sim.company && sim.company.offer)) return 'Nobody has offered to buy the company.'; break;
    default: break;
  }
  if (row.special === 'launch' || row.special === 'raise' || row.special === 'sell' || row.special === 'acquire') {
    if (!sim.company) return 'There is no company here.';
  }
  if (row.target && row.special !== 'hire' && choices && !choices.length) return 'There is nobody to choose.';
  return '';
}

function optionsFor(w, sim) {
  return LEAD_DIRECTIVES.filter((r) => r.scales.includes(sim.scale)).map((row) => {
    const choices = choicesFor(row, w, sim);
    return {
      id: row.id, name: nameFor(row, sim.scale), hint: row.hint, target: row.target || null, choices,
      options: row.options ? row.options.map((o) => ({ id: o.id, name: o.name })) : null, text: row.text || null,
      reason: unavailable(row, w, sim, choices)
    };
  });
}

/**
 * The directives you can give now at this world's scale (only those that can apply: a war needs
 * a faction of yours and another, "Sell the company" needs an offer).
 * @param {object} project
 * @returns {{ id, name, hint, target: null|'person'|'department'|'rival'|'faction'|'place', choices: {id, name}[]|null,
 *   options: {id, name}[]|null, text: null|'required'|'optional' }[]}
 */
export function leadOptions(project) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  return optionsFor(w, sim).filter((o) => !o.reason).map(({ reason, ...o }) => { void reason; return o; });
}

// ---------- free words ----------

function findTarget(o, w, sim, said) {
  if (!o.target || !o.choices) return null;
  const ids = new Set(o.choices.map((c) => c.id));
  if (o.target === 'person') {
    const hit = namedIn(w.chars.filter((c) => ids.has(c.id)), said)[0];
    return hit ? hit.id : null;
  }
  if (o.target === 'place') {
    const pool = w.locs.filter((l) => ids.has(l.id));
    const hit = namedIn(pool, said)[0] || locationInText(pool, said);
    return hit ? hit.id : null;
  }
  // Factions answer to their name and to their codex keys ("Northgate", "sales", "paragon").
  const pool = w.factions.filter((f) => ids.has(f.id));
  const hit = namedIn(pool, said)[0] || pool.find((f) => (f.keys || []).some((k) => String(k).length >= 4 && hasWord(said, k)));
  return hit ? hit.id : null;
}

/** The target when the words name none: the only choice, or for a place the one in view; else null. */
function defaultTarget(o, sim) {
  if (!o.choices || !o.choices.length || o.target === 'person') return null;
  if (o.choices.length === 1) return o.choices[0].id;
  if (o.target === 'place') return (o.choices.find((c) => c.id === sim.focusId || c.id === sim.settings.focusLocationId) || o.choices[0]).id;
  return null;
}

function pickOption(o, said) {
  if (!o.options) return null;
  const down = LEAD_OPTION_WORDS.down.some((wd) => hasWord(said, wd));
  const up = LEAD_OPTION_WORDS.up.some((wd) => hasWord(said, wd));
  return (down && !up ? o.options[1] || o.options[0] : o.options[0]).id;
}

function ruleOrder(w, sim, said, avail) {
  const ids = new Set(avail.map((o) => o.id));
  let o = null;
  for (const k of LEAD_KEYWORDS) {
    if (!ids.has(k.id)) continue;
    if (k.words.some((wd) => hasWord(said, wd))) { o = avail.find((x) => x.id === k.id); break; }
  }
  let targetId = o ? findTarget(o, w, sim, said) : null;
  // An order that needs a target the words do not name ("fire someone", "sue them") is said
  // instead of landing on whoever happens to be first.
  if (o && o.target && !targetId) targetId = defaultTarget(o, sim);
  if (o && o.target && !targetId) o = null;
  if (!o) {
    o = avail.find((x) => x.id === 'announce');
    targetId = null;
  }
  return { id: o.id, targetId, option: pickOption(o, said), text: said };
}

/**
 * Map free words to the nearest directive without a model: the first LEAD_KEYWORDS row with a
 * word in the text (among directives available now), the person, faction or place named in it,
 * raise or cut from the option words; anything else becomes an announcement (a decree, a house
 * rule) in your own words.
 * @returns {{ id: string, targetId: string|null, option: string|null, text: string }}
 */
export function interpretDirective(project, text) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  const said = clip(String(text || '').trim(), 400);
  return ruleOrder(w, sim, said, optionsFor(w, sim).filter((o) => !o.reason));
}

async function interpret(tc, said) {
  const { sim, w } = tc;
  const avail = optionsFor(w, sim).filter((o) => !o.reason);
  if (tc.ctx && typeof tc.ctx.run === 'function' && sim.settings.mode !== 'rules') {
    const res = await callModel(tc, 'sim.directive', {
      world: worldLine(tc.project), time: simTime(sim).label, title: leadTitle(sim.scale), scale: scaleOf(sim).name,
      directives: avail.map((o) => `${o.id}: ${o.name} - ${o.hint}${o.target ? ` (choose a ${o.target}: ${(o.choices || []).slice(0, 12).map((c) => c.name).join(', ')})` : ''}${o.options ? ` [option: ${o.options.map((x) => x.id).join(' | ')}]` : ''}`).join('\n'),
      people: living(w, sim).map((id) => nameOf(w, id)).join(', ') || '(nobody)', said
    });
    const v = !res.error && res.value && typeof res.value === 'object' ? res.value : null;
    const o = v ? avail.find((x) => x.id === norm(v.directive)) : null;
    if (o) {
      let targetId = null;
      if (o.choices) {
        const hit = resolveEntry(o.choices, v.target);
        targetId = hit ? hit.id : findTarget(o, w, sim, said);
        if (!targetId) targetId = defaultTarget(o, sim);
      }
      if (!(o.target && !targetId)) {
        const opt = o.options ? (o.options.find((x) => x.id === norm(v.option)) || { id: pickOption(o, said) }).id : null;
        return {
          order: { id: o.id, targetId, option: opt, text: clip(String(v.text || '').trim(), 300) || said },
          via: 'model', line: clip(String(v.line || '').trim(), 300),
          nudge: { approval: clamp(finite(v.approval), -5, 5), morale: clamp(finite(v.morale), -5, 5) }
        };
      }
    }
  }
  return { order: ruleOrder(w, sim, said, avail), via: 'rules', line: '', nudge: null };
}

// ---------- applying an order ----------

function resolveTarget(row, w, sim, targetId) {
  if (!row.target) return null;
  const choices = choicesFor(row, w, sim) || [];
  const hit = choices.find((c) => c.id === targetId) || (targetId ? resolveEntry(choices, targetId) : null);
  if (!hit) {
    if (row.special === 'hire') return null;
    throw new SimError('bad_action', `Choose ${row.target === 'person' ? 'who' : row.target === 'place' ? 'where' : 'which one'} first`);
  }
  return { kind: row.target, id: hit.id, name: hit.name };
}

function effectCtx(tc, target, ruler) {
  const { sim, w } = tc;
  const crowds = Object.entries(sim.crowds || {});
  const ctx = { placeId: null, vars: {}, cause: '' };
  if (target && target.kind === 'person') {
    ctx.people = [target.id];
    ctx.placeId = sim.agents[target.id].locationId || null;
  }
  if (target && target.kind === 'place') {
    ctx.placeId = target.id;
    let inside = crowds.filter(([id]) => w.locById.has(id) && isWithin(w, id, target.id)).map(([, c]) => c);
    if (!inside.length) {
      const up = ancestors(w, target.id).find((id) => sim.crowds && sim.crowds[id]);
      if (up) inside = [sim.crowds[up]];
    }
    ctx.crowds = inside;
    ctx.crowd = inside[0] || null;
  } else {
    const ruled = ruler ? crowds.filter(([, c]) => c.controllerId === ruler).map(([, c]) => c) : [];
    ctx.crowds = ruled.length ? ruled : crowds.map(([, c]) => c);
  }
  if (target && (target.kind === 'department' || target.kind === 'rival' || target.kind === 'faction')) {
    ctx.factionId = target.id;
    ctx.faction = sim.factions && sim.factions[target.id] ? sim.factions[target.id] : null;
    if (ruler && ruler !== target.id) { ctx.rivalId = ruler; ctx.rival = sim.factions[ruler]; }
  } else if (ruler) {
    ctx.factionId = ruler;
    ctx.faction = sim.factions[ruler];
  }
  return ctx;
}

/** `ruler.<res>` effects go to your own faction (as `faction.` or `rival.` of this context); dropped without one. */
function translate(effects, ctx, ruler) {
  const out = {};
  for (const [path, v] of Object.entries(effects || {})) {
    if (!path.startsWith('ruler.')) { out[path] = v; continue; }
    if (!ruler) continue;
    const key = path.slice(6);
    if (ctx.rivalId === ruler) out[`rival.${key}`] = (out[`rival.${key}`] || 0) + v;
    else if (ctx.factionId === ruler) out[`faction.${key}`] = (out[`faction.${key}`] || 0) + v;
  }
  return out;
}

function logUser(tc, text, { actorId = null, targetId = null, locationId = null, leadId = '' } = {}) {
  const ev = makeEvent(tc.t, 'user', { actorId, targetId, locationId, text });
  if (!ev.text) return null;
  if (leadId) ev.leadId = leadId;
  tc.sim.log.push(ev);
  tc.events.push(ev);
  return ev;
}

/** A new adult in this world (a hire or a guest), tagged to it like a god newcomer. */
function addPerson(tc, { factionId = null, guest = false, hint = '' } = {}) {
  const { sim, w, project } = tc;
  const r = tc.wr;
  const company = !!sim.company;
  const name = genName(r, w.chars.map((c) => c.name));
  const occupation = company ? r.pick(COMPANY.hireJobs) : guest ? 'house guest' : r.pick(NEWCOMER.occupations);
  const personality = company ? r.pick(COMPANY.hireTraits) : 'charming, restless, hard to read';
  const mates = factionId ? memberIds(w, sim, factionId) : living(w, sim);
  const mate = mates[0] || null;
  const homeId = (mate && w.home.get(mate)) || (w.locs[0] && w.locs[0].id) || null;
  const workId = !guest && mate ? w.work.get(mate) || null : null;
  const homeName = homeId ? placeOf(w, homeId) : 'home';
  const workName = workId ? placeOf(w, workId) : homeName;
  const fname = factionId && w.factionById.has(factionId) ? w.factionById.get(factionId).name : '';
  const entry = newEntry('character', {
    name, summary: clip(hint || `${name}, ${occupation}${fname ? ` in ${fname}` : ''}. New here.`, 400), keys: [name.split(' ')[0]],
    fields: {
      age: String(22 + r.int(24)), occupation, personality, appearance: 'a new face, sharp clothes, watchful eyes', visual: 'adult, new face, sharp clothes, watchful eyes',
      secrets: '', goals: [company ? 'Make a name here fast' : 'Find out what this place is really like'], homeId,
      schedule: workId ? `morning: ${workName} at work; afternoon: ${workName} at work; evening: ${homeName}; night: ${homeName} asleep` : `morning: ${homeName}; afternoon: ${homeName}; evening: ${homeName}; night: ${homeName} asleep`,
      ...(factionId ? { factionId, factionRole: company ? 'new hire' : 'newcomer' } : {}),
      ext: { worldId: sim.id, newcomer: true, ...(workId ? { workId } : {}) }
    }
  });
  project.codex.push(entry);
  if (Array.isArray(sim.castIds)) sim.castIds.push(entry.id);
  const w2 = buildWorld(project, sim);
  const rng = createRng(sim.rngState);
  const agent = initAgent(w2, sim, entry, rng);
  agent.locationId = workId && tc.minute >= COMPANY.workFrom && tc.minute < COMPANY.workTo ? workId : homeId || agent.locationId;
  agent.asleep = false;
  agent.activity = 'just arrived';
  agent.activityId = '';
  sim.agents[entry.id] = agent;
  seedRelations(w2, sim.agents, [entry.id]);
  sim.rngState = rng.state;
  tc.rng = createRng(sim.rngState);
  addMemory(agent, { t: tc.t, kind: 'event', text: company ? `I was hired${fname ? ` into ${fname}` : ''}. First weeks: say yes to everything and learn who matters.` : 'I came to stay here.', importance: 7 });
  return entry;
}

/** Someone leaves the world for good (fired, exiled, thrown out): out of the cast, their things dropped. */
function removePerson(tc, id, gone) {
  const { sim } = tc;
  const a = sim.agents[id];
  if (!a) return;
  a.gone = gone;
  a.goneT = tc.t;
  a.activity = 'gone';
  a.activityId = '';
  a.asleep = false;
  if (a.transit) delete a.transit;
  if (!Array.isArray(sim.goneIds)) sim.goneIds = [];
  if (!sim.goneIds.includes(id)) sim.goneIds.push(id);
  for (const st of Object.values(sim.items || {})) if (st.ownerId === id) { st.ownerId = null; st.locationId = a.locationId; }
  for (const f of Object.values(sim.factions || {})) if (f.leaderId === id) f.leaderId = null;
  if (sim.company && sim.company.leakerId === id) sim.company.leakerId = null;
  if (sim.playerId === id) { sim.playerId = null; sim.playerSessionId = null; }
  if (sim.lead) sim.lead.council = sim.lead.council.filter((x) => x !== id);
}

function opinionShifts(tc, op, targetId, factionId) {
  const { sim, w } = tc;
  const o = op || {};
  const ids = living(w, sim);
  const deltas = new Map();
  const add = (id, d) => { if (d) deltas.set(id, (deltas.get(id) || 0) + d); };
  for (const id of ids) {
    if (id === targetId) continue;
    if (o.all) add(id, o.all);
    if (targetId && (o.friends || o.foes)) {
      const r = sim.agents[id].relations && sim.agents[id].relations[targetId];
      if (r && r.affinity >= 30) add(id, o.friends || 0);
      if (r && r.affinity <= -20) add(id, o.foes || 0);
    }
    if (factionId && o.members && factionOfChar(w, w.charById.get(id)) === factionId) add(id, o.members);
  }
  if (targetId && o.target) add(targetId, o.target);
  for (const [id, d] of deltas) shiftOpinion(sim, id, d);
  return { deltas, count: ids.length };
}

function react(tc, deltas, skip) {
  const { sim, w } = tc;
  const loud = [...deltas.entries()].filter(([id, d]) => Math.abs(d) >= 12 && id !== skip && sim.agents[id] && !sim.agents[id].asleep && !sim.agents[id].dead && !sim.agents[id].gone)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || (a[0] < b[0] ? -1 : 1)).slice(0, LEAD.reactionsMax);
  for (const [id, d] of loud) {
    const ev = makeEvent(tc.t, 'action', { actorId: id, locationId: sim.agents[id].locationId, text: fillLine(tc.wr.pick(d > 0 ? LEAD_REACTIONS.good : LEAD_REACTIONS.bad), { name: nameOf(w, id) }) });
    sim.log.push(ev);
    tc.events.push(ev);
  }
}

/** The special part of an order. Returns { line?, lines?, ok?, approval?, opinion?, extra?, removeId?, gone?, logged?, skipEffects? }. */
function special(tc, row, target, vars, text) {
  const { sim, w } = tc;
  const c = sim.company;
  const r = tc.wr;
  switch (row.special) {
    case 'hire': {
      const entry = addPerson(tc, { factionId: target ? target.id : null });
      vars.name = entry.name;
      if (!target) vars.faction = c ? c.name : 'the place';
      return { extra: { personId: entry.id } };
    }
    case 'guest': {
      const entry = addPerson(tc, { guest: true, hint: text });
      vars.name = entry.name;
      return { extra: { personId: entry.id } };
    }
    case 'remove': {
      addMemory(sim.agents[target.id], { t: tc.t, kind: 'event', text: `The ${vars.title} threw me out. I will make them regret it.`, importance: 10 });
      return { removeId: target.id, gone: sim.scale === 'company' ? 'fired' : sim.scale === 'house' ? 'thrown out' : 'exiled' };
    }
    case 'promote': {
      const fid = factionOfChar(w, w.charById.get(target.id));
      if (fid && sim.factions && sim.factions[fid]) {
        sim.factions[fid].leaderId = target.id;
        sim.factions[fid].influence = round1(clamp(finite(sim.factions[fid].influence) + 4, 0, 100));
        vars.faction = w.factionById.get(fid).name;
      }
      addMemory(sim.agents[target.id], { t: tc.t, kind: 'event', text: `The ${vars.title} promoted me${vars.faction ? ` to run ${vars.faction}` : ''}.`, importance: 8 });
      return { extra: { factionId: fid || null } };
    }
    case 'appoint': {
      if (!sim.lead.council.includes(target.id)) sim.lead.council.push(target.id);
      sim.lead.council = sim.lead.council.slice(-6);
      addMemory(sim.agents[target.id], { t: tc.t, kind: 'event', text: `The ${vars.title} gave me a place at their side.`, importance: 8 });
      return {};
    }
    case 'launch': {
      const res = launchProduct(tc);
      if (res.event) { res.event.type = 'user'; res.event.leadId = row.id; }
      return { logged: true, line: res.event ? res.event.text : '', ok: res.ok, approval: res.ok ? 4 : -6, opinion: { all: res.ok ? 3 : -5 }, extra: { launched: res.ok } };
    }
    case 'raise': {
      const tooMany = c.raises >= 4;
      if (c.reputation < 25 || tooMany) {
        addCompany(c, 'reputation', -3);
        return { lines: COMPANY.lines.raiseFail, ok: false, approval: -6, extra: { amount: 0 } };
      }
      const amount = Math.round(c.valuation * 0.12 * clamp(c.reputation / 60, 0.4, 1.4) / (1 + 0.5 * c.raises));
      c.cash = Math.round(c.cash + amount);
      c.valuation = Math.round(c.valuation + amount);
      c.raises += 1;
      addCompany(c, 'reputation', 1);
      const inv = w.factions.find((f) => INVESTOR_RE.test(`${f.name} ${f.summary}`) && sim.factions && sim.factions[f.id]);
      if (inv) sim.factions[inv.id].influence = round1(clamp(finite(sim.factions[inv.id].influence) + 6, 0, 100));
      vars.amount = money(amount);
      return { lines: COMPANY.lines.raise, ok: true, extra: { amount } };
    }
    case 'acquire': {
      const cost = Math.round(Math.max(0, c.cash) * 0.35);
      if (c.cash <= 0 || cost < c.burn * 0.5) return { lines: COMPANY.lines.acquireFail, ok: false, approval: -3, opinion: { all: -1 }, skipEffects: true };
      c.cash -= cost;
      addCompany(c, 'valuation', 20);
      addCompany(c, 'revenue', 10);
      addCompany(c, 'reputation', 3);
      addCompany(c, 'morale', -3);
      if (sim.factions && sim.factions[target.id]) {
        sim.factions[target.id].acquired = true;
        for (const f of Object.values(sim.factions)) if (f.stances && f.stances[target.id]) { f.stances[target.id].war = false; f.stances[target.id].treaty = 'acquired'; }
      }
      vars.amount = money(cost);
      return { lines: COMPANY.lines.acquire, ok: true, extra: { amount: cost } };
    }
    case 'sell': {
      const offer = c.offer;
      c.cash = Math.round(c.cash + offer.amount);
      c.owner = offer.from;
      c.offer = null;
      addCompany(c, 'morale', -8);
      vars.rival = offer.from;
      vars.amount = money(offer.amount);
      return { lines: COMPANY.lines.sell, ok: true, extra: { amount: offer.amount, owner: offer.from } };
    }
    case 'investigate': {
      const pool = living(w, sim);
      let suspect = c ? c.leakerId : null;
      let lines = LEAD_INVESTIGATE.found;
      if (!suspect && !c) {
        const worst = pool.slice().sort((a, b) => opinionOf(sim, a) - opinionOf(sim, b) || (a < b ? -1 : 1))[0];
        if (worst && opinionOf(sim, worst) < -10) { suspect = worst; lines = LEAD_INVESTIGATE.plot; }
      }
      if (suspect && pool.includes(suspect) && r.chance(0.7)) {
        vars.name = nameOf(w, suspect);
        if (c) c.leakerId = null;
        shiftOpinion(sim, suspect, -25);
        addMemory(sim.agents[suspect], { t: tc.t, kind: 'event', text: `The ${vars.title} knows what I did.`, importance: 9 });
        return { lines, ok: true, extra: { found: suspect }, targetId: suspect };
      }
      return { lines: LEAD_INVESTIGATE.nothing, ok: false, extra: { found: null } };
    }
    case 'goal': {
      sim.lead.goal = clip(text, 200);
      return {};
    }
    case 'meet': {
      const entry = w.charById.get(target.id);
      const a = sim.agents[target.id];
      const op = opinionOf(sim, target.id);
      const secret = String((entry.fields && entry.fields.secrets) || '').trim();
      const goal = String(a.goal || (entry.fields && Array.isArray(entry.fields.goals) && entry.fields.goals[0]) || 'keep their head down').trim().replace(/\.$/, '');
      const kind = op <= -30 ? 'hostile' : op >= 15 && secret ? 'open' : 'guarded';
      vars.secret = clip(secret, 220);
      vars.goal = goal.charAt(0).toLowerCase() + goal.slice(1);
      addMemory(a, { t: tc.t, kind: 'event', text: `I had a private talk with the ${vars.title}.${kind === 'open' ? ' I told them more than I meant to.' : ''}`, importance: 5 });
      return { lines: LEAD_MEET[kind], extra: { revealed: kind === 'open' ? 'secret' : kind === 'guarded' ? 'goal' : 'nothing' } };
    }
    case 'gather': {
      const awake = living(w, sim).filter((id) => !sim.agents[id].asleep && sim.agents[id].locationId);
      const counts = new Map();
      for (const id of awake) counts.set(sim.agents[id].locationId, (counts.get(sim.agents[id].locationId) || 0) + 1);
      const place = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
      if (place) {
        for (const id of awake) { sim.agents[id].locationId = place[0]; sim.agents[id].activity = 'at the house meeting'; sim.agents[id].activityId = ''; }
        vars.place = placeOf(w, place[0]);
      }
      return { extra: { placeId: place ? place[0] : null } };
    }
    default:
      return {};
  }
}

/**
 * Give an order. Applies its effects, logs it as a `user` event, everyone who hears it remembers,
 * opinions of you shift (the target, their friends and foes, a department's members, everyone),
 * up to two people react out loud, and your approval moves.
 * @param {object|null} ctx  needed only for free words in model mode
 * @param {object} project
 * @param {{ id?: string, targetId?: string, option?: string, text?: string }|string} directive
 * @param {{ signal?: AbortSignal, onEvent?: (ev: object) => void }} [opts]
 * @returns {Promise<{ events: object[], value: { id, name, option, targetId, via: 'button'|'rules'|'model', line, ok, approval, delta, extra } }>}
 */
export async function leadAct(ctx, project, directive, { signal, onEvent } = {}) {
  const sim = needSim(project);
  requireLead(sim, 'Giving orders');
  const d = typeof directive === 'string' ? { text: directive } : { ...(directive || {}) };
  const tc = worldContext(ctx, project, { signal });
  ensureCompany(tc.w, sim, tc.scale);
  ensureLead(tc.w, sim);
  let order = d;
  let via = 'button';
  let modelLine = '';
  let nudge = null;
  if (!d.id || d.id === 'free') {
    const said = clip(String(d.text || '').trim(), 400);
    if (!said) throw new SimError('bad_action', 'Write the order first');
    const res = await interpret(tc, said);
    order = res.order;
    via = res.via;
    modelLine = res.line;
    nudge = res.nudge;
  }
  const row = LEAD_DIRECTIVES.find((x) => x.id === order.id && x.scales.includes(sim.scale));
  if (!row) throw new SimError('bad_action', `There is no order "${order.id}" at this scale`);
  const reason = unavailable(row, tc.w, sim, choicesFor(row, tc.w, sim));
  if (reason) throw new SimError('bad_action', reason);
  const opt = row.options ? (row.options.find((o) => o.id === order.option) || row.options[0]) : null;
  const spec = { ...row, ...(opt || {}) };
  const target = resolveTarget(row, tc.w, sim, order.targetId);
  const text = clip(String(order.text || '').trim(), 300);
  if (row.text === 'required' && !text) throw new SimError('bad_action', 'Write what you want to say');
  const { w } = tc;
  const title = leadTitle(sim.scale);
  const before = sim.lead.approval;
  const vars = {
    title, text, company: sim.company ? sim.company.name : '', product: sim.company ? sim.company.productName : '',
    name: target && target.kind === 'person' ? target.name : 'someone', faction: target && target.kind !== 'person' && target.kind !== 'place' ? target.name : '',
    place: target && target.kind === 'place' ? target.name : target && target.kind === 'person' ? placeOf(w, sim.agents[target.id].locationId) : '',
    rival: '', amount: '', secret: '', goal: ''
  };
  const ruler = rulerOf(w, sim);
  const ctxFx = effectCtx(tc, target, ruler);
  const sp = special(tc, row, target, vars, text);
  if (!sp.skipEffects) applyEffects(tc, translate(spec.effects, ctxFx, ruler), ctxFx);
  // The line in the feed: the model's words, else this order's lines.
  const lines = sp.lines || linesFor(spec, sim.scale);
  const line = modelLine || sp.line || (lines.length ? fillLine(tc.wr.pick(lines), vars) : `You give the order: ${nameFor(row, sim.scale).toLowerCase()}.`);
  const personId = sp.targetId || (target && target.kind === 'person' ? target.id : null) || (sp.extra && sp.extra.personId) || null;
  let ev = null;
  if (sp.logged) ev = tc.events[tc.events.length - 1] || null;
  else ev = logUser(tc, line, { targetId: personId, locationId: target && target.kind === 'place' ? target.id : null, leadId: row.id });
  if (ev && modelLine && sp.logged) ev.text = modelLine;
  const imp = clamp(Math.round(finite(spec.effects && spec.effects.memory, 6)), 1, 10);
  if (!sp.logged) rememberWithin(tc, null, line, imp, personId && sim.agents[personId] ? [personId] : []);
  // Opinions, reactions, approval.
  const { deltas, count } = opinionShifts(tc, sp.opinion || spec.opinion, target && target.kind === 'person' ? target.id : null, target && target.kind !== 'person' && target.kind !== 'place' ? target.id : null);
  for (const [id, dd] of deltas) {
    const a = sim.agents[id];
    if (!a || a.dead || Math.abs(dd) < 15) continue;
    addMemory(a, { t: tc.t, kind: 'thought', text: dd > 0 ? `The ${title} did right by me: ${clip(line, 140)}` : `I will not forget what the ${title} did: ${clip(line, 140)}`, importance: 7 });
  }
  react(tc, deltas, sp.removeId);
  const avg = count ? [...deltas.values()].reduce((s, x) => s + x, 0) / count : 0;
  let approval = finite(sp.approval, finite(spec.approval)) + avg * 0.3;
  if (nudge) {
    approval += nudge.approval;
    if (sim.company && nudge.morale) addCompany(sim.company, 'morale', nudge.morale);
  }
  sim.lead.approval = round1(clamp(sim.lead.approval + approval, 0, 100));
  if (sp.removeId) removePerson(tc, sp.removeId, sp.gone);
  sim.lead.orders += 1;
  sim.lead.last = { id: row.id, t: tc.t, line: clip(line, 200) };
  noteApproval(sim, tc.t);
  tc.commit();
  const max = Math.max(1, Math.floor(finite(sim.settings.maxLog, 2000)));
  if (sim.log.length > max) sim.log.splice(0, sim.log.length - max);
  if (typeof onEvent === 'function') for (const e of tc.events) onEvent(e);
  return {
    events: tc.events,
    value: {
      id: row.id, name: nameFor(row, sim.scale), option: opt ? opt.id : null, targetId: target ? target.id : null, via, line,
      ok: sp.ok !== false, approval: sim.lead.approval, delta: round1(sim.lead.approval - before), extra: sp.extra || {}
    }
  };
}

/**
 * What the leader panel shows: title, approval and its trend, goal, latest order, purse, the
 * faction you govern through, your council, your strongest supporters and critics, and the
 * company dashboard at the company scale.
 */
export function leadView(project) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  const l = sim.lead || null;
  const people = living(w, sim).map((id) => ({ id, name: nameOf(w, id), opinion: Math.round(opinionOf(sim, id)) }));
  const ruler = l && l.factionId && w.factionById.has(l.factionId) ? w.factionById.get(l.factionId).name : '';
  return {
    title: leadTitle(sim.scale), leading: sim.role === 'lead', approval: l ? Math.round(l.approval) : null, trend: approvalTrend(sim),
    goal: l ? l.goal : '', last: l && l.last ? { ...l.last } : null, orders: l ? l.orders : 0, crises: l ? l.crises : 0, treasury: l ? Math.round(l.treasury) : null,
    ruler, council: l ? l.council.filter((id) => w.charById.has(id)).map((id) => ({ id, name: nameOf(w, id) })) : [],
    supporters: people.filter((p) => p.opinion >= 10).sort((a, b) => b.opinion - a.opinion).slice(0, 3),
    critics: people.filter((p) => p.opinion <= -10).sort((a, b) => a.opinion - b.opinion).slice(0, 3),
    company: companyView(sim)
  };
}
