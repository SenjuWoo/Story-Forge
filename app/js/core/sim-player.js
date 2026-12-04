// Living world: the player's side. A world has a role the user can switch at any time:
//   watch  "Watch"        look, follow and novelise; nothing changes the world
//   live   "Live in it"   own one character; each player turn runs one
//                          tick around them; the people there react and remember
//   god    "Play god"     every tool (sim-god.js and intervene/worldEvent in sim.js)
//   lead   CEO / Mayor / Ruler / Head of the house (0.4.0): orders instead of miracles
//          (sim-lead.js), with an approval rating (sim-approval.js)
// The player turn API below is what the Play package builds on: setRole, playerView,
// playerOptions, parsePlayerInput, suggestPlayerActions, playerTurn. Conversations with the player
// are real chat turns: the player's line and the reply are mirrored into a play session (the one
// `possess` opens) whose id is kept on `sim.playerSessionId`.

import { clamp } from './util.js';
import { newMsg } from './schema.js';
import { PLAYER_REPLIES, SIM_ROLES } from '../data/simrules.js';
import { addMemory, scoreMemories } from './sim-memory.js';
import { resolveEntry, clip, shortName, normalizeName } from './sim-names.js';
import {
  SimError, buildWorld, clockT, nameOf, placeOf, fillLine, makeEvent, relationOf, shiftRelation, locationInText
} from './sim-world.js';
import { record, applyEffects, travelAction, applyRulesAction } from './sim-rules.js';
import { callModel, worldLine, feelingWords, classifyActivity } from './sim-director.js';
import { wanderOptions } from './sim-places.js';
import { runWorldTick, simTime, possess, recentEvents } from './sim.js';
import { ensureLead, leadTitle } from './sim-approval.js';

export const ROLE_IDS = SIM_ROLES.map((r) => r.id);
/** Player action kinds. */
export const PLAYER_KINDS = ['go', 'talk', 'do', 'wait', 'give', 'take', 'free'];

function needSim(project) {
  if (!project || !project.sim) throw new SimError('no_sim', 'Start the living world first');
  return project.sim;
}

function log(sim, ev) {
  sim.log.push(ev);
  const max = Math.max(1, Math.floor(Number(sim.settings.maxLog) || 2000));
  if (sim.log.length > max) sim.log.splice(0, sim.log.length - max);
  return ev;
}

/**
 * Switch the world's role. "Live in it" needs a living character (charId, else the one played
 * before). Logs a `system` line. Returns the sim.
 * @param {object} project
 * @param {'watch'|'live'|'god'} role
 * @param {{ charId?: string }} [opts]
 */
export function setRole(project, role, { charId } = {}) {
  const sim = needSim(project);
  if (!ROLE_IDS.includes(role)) throw new SimError('bad_action', `Unknown mode "${role}"`);
  const w = buildWorld(project, sim);
  if (role === 'live') {
    const id = charId || sim.playerId;
    if (!id || !w.charById.has(id) || !sim.agents[id]) throw new SimError('bad_action', 'Pick the character you want to be');
    if (sim.agents[id].dead) throw new SimError('bad_action', `${nameOf(w, id)} is dead`);
    if (sim.playerId !== id) sim.playerSessionId = null;
    sim.playerId = id;
    const a = sim.agents[id];
    if (a.dormant) { delete a.dormant; delete a.dormantSince; }
  }
  // 0.4.0: leading starts (or resumes) the leader's standing; the label is the title at this scale.
  if (role === 'lead') ensureLead(w, sim);
  const was = sim.role;
  sim.role = role;
  if (was !== role || role === 'live') {
    const label = roleName(role, sim.scale);
    log(sim, makeEvent(clockT(sim.clock), 'system', { actorId: role === 'live' ? sim.playerId : null, text: role === 'live' ? `${label}: you are ${nameOf(w, sim.playerId)}.` : `${label}.` }));
  }
  return sim;
}

function playerAgent(sim, w) {
  const id = sim.playerId;
  if (sim.role !== 'live') throw new SimError('not_allowed', 'Switch to "Live in it" to play a character');
  if (!id || !sim.agents[id] || !w.charById.has(id)) throw new SimError('no_player', 'Pick the character you want to be');
  if (sim.agents[id].dead) throw new SimError('no_player', `${nameOf(w, id)} is dead. Pick someone else or revive them in "Play god".`);
  return { id, agent: sim.agents[id] };
}

function carried(w, sim, id) {
  return (w.items || []).filter((it) => sim.items && sim.items[it.id] && sim.items[it.id].ownerId === id);
}

function lyingAt(w, sim, locId) {
  return (w.items || []).filter((it) => sim.items && sim.items[it.id] && !sim.items[it.id].ownerId && sim.items[it.id].locationId === locId);
}

function peopleHere(w, sim, id) {
  const loc = sim.agents[id].locationId;
  return Object.keys(sim.agents).filter((o) => o !== id && w.charById.has(o) && !sim.agents[o].dead && loc && sim.agents[o].locationId === loc);
}

/**
 * What the player sees now.
 * @returns {{ charId, name, entry, agent, location, time: string, here: { id, name, activity, asleep, feel }[],
 *   exits: { id, name }[], carrying: { id, name }[], lying: { id, name }[], recent: object[], sessionId: string|null }}
 */
export function playerView(project) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  const { id, agent } = playerAgent(sim, w);
  const loc = agent.locationId && w.locById.has(agent.locationId) ? w.locById.get(agent.locationId) : null;
  return {
    charId: id, name: nameOf(w, id), entry: w.charById.get(id), agent, location: loc, time: simTime(sim).label,
    here: peopleHere(w, sim, id).map((o) => ({ id: o, name: nameOf(w, o), activity: sim.agents[o].asleep ? 'asleep' : sim.agents[o].activity, asleep: !!sim.agents[o].asleep, feel: feelingWords(relationOf(sim.agents[o], id)) })),
    exits: loc ? wanderOptions(w, loc.id).map((x) => ({ id: x, name: w.locById.get(x).name })) : [],
    carrying: carried(w, sim, id).map((it) => ({ id: it.id, name: it.name })),
    lying: loc ? lyingAt(w, sim, loc.id).map((it) => ({ id: it.id, name: it.name })) : [],
    recent: recentEvents(sim, { count: 12 }).filter((e) => e.type !== 'system' && (!loc || !e.locationId || e.locationId === loc.id || e.actorId === id || e.targetId === id)),
    sessionId: sim.playerSessionId || null
  };
}

/**
 * Suggested actions without a model: go to each place in reach, talk to each person here, the
 * obvious things to do, take what lies here, give what you carry, wait.
 * @returns {{ label, kind, target, text }[]}
 */
export function playerOptions(project) {
  const v = playerView(project);
  const out = [];
  for (const p of v.here.filter((x) => !x.asleep).slice(0, 4)) out.push({ label: `Talk to ${shortName(p.name)}`, kind: 'talk', target: p.id, text: '' });
  for (const x of v.exits.slice(0, 4)) out.push({ label: `Go to ${x.name}`, kind: 'go', target: x.id, text: '' });
  const n = v.agent.needs || {};
  if (n.hunger > 50) out.push({ label: 'Eat something', kind: 'do', target: '', text: 'eats something' });
  if (n.energy < 30) out.push({ label: 'Rest', kind: 'do', target: '', text: 'lies down to rest' });
  for (const it of v.lying.slice(0, 2)) out.push({ label: `Take ${it.name}`, kind: 'take', target: it.id, text: '' });
  if (v.carrying.length && v.here.length) out.push({ label: `Give ${v.carrying[0].name} to ${shortName(v.here[0].name)}`, kind: 'give', target: v.here[0].id, item: v.carrying[0].id, text: '' });
  out.push({ label: 'Look around', kind: 'do', target: '', text: 'looks around and takes in the place' });
  out.push({ label: 'Wait', kind: 'wait', target: '', text: '' });
  return out;
}

/**
 * Read free text as an action: "go to the docks", "talk to Mara: hello", "tell Mara I'm leaving",
 * "\"Hello\"" (to whoever is here), "take the key", "give the key to Mara", "wait"; anything else is
 * something the player does. Names and places resolve tolerantly.
 * @returns {{ kind: string, target?: string, item?: string, text: string }}
 */
export function parsePlayerInput(project, text) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  const raw = String(text || '').trim();
  const me = sim.playerId;
  const here = me && sim.agents[me] ? peopleHere(w, sim, me) : [];
  const hereEntries = here.map((id) => w.charById.get(id));
  const person = (s) => (resolveEntry(hereEntries, s) || resolveEntry(w.chars.filter((c) => c.id !== me), s) || {}).id || null;
  const place = (s) => (resolveEntry(w.locs, s) || locationInText(w.locs, s) || {}).id || null;
  const item = (s, pool) => (resolveEntry(pool, s) || {}).id || null;
  if (!raw || /^(wait|rest a while|pass|do nothing|z+)\.?$/i.test(raw)) return { kind: 'wait', text: '' };
  let m = /^(?:go|walk|head|run|travel|move)\s+(?:to(?:wards)?\s+|into\s+|back\s+to\s+)?(.+)$/i.exec(raw);
  if (m && place(m[1])) return { kind: 'go', target: place(m[1]), text: '' };
  m = /^(?:talk|speak)\s+(?:to|with)\s+([^:,]+)(?:[:,]\s*(.*))?$/i.exec(raw);
  if (m && person(m[1])) return { kind: 'talk', target: person(m[1]), text: (m[2] || '').trim() };
  m = /^(?:say|tell|ask|whisper|shout)\s+(?:to\s+)?([^:,"]+?)\s*[:,]\s*(.+)$/i.exec(raw) || /^(?:tell|ask|whisper to)\s+(\S+(?:\s\S+)?)\s+(.+)$/i.exec(raw);
  if (m && person(m[1])) return { kind: 'talk', target: person(m[1]), text: m[2].trim() };
  m = /^(?:take|pick up|grab|steal)\s+(.+)$/i.exec(raw);
  if (m) {
    const loc = me && sim.agents[me] ? sim.agents[me].locationId : null;
    const it = item(m[1], loc ? lyingAt(w, sim, loc) : []) || item(m[1], (w.items || []).filter((x) => sim.items && sim.items[x.id] && sim.items[x.id].ownerId && sim.items[x.id].locationId === loc));
    if (it) return { kind: 'take', item: it, text: '' };
  }
  m = /^(?:give|hand|offer)\s+(.+?)\s+to\s+(.+)$/i.exec(raw);
  if (m && me) {
    const it = item(m[1], carried(w, sim, me));
    const to = person(m[2]);
    if (it && to) return { kind: 'give', item: it, target: to, text: '' };
  }
  if (/^["“']/.test(raw) && here.length) {
    const last = [...sim.log].reverse().find((e) => e.type === 'talk' && ((e.actorId === me && here.includes(e.targetId)) || (e.targetId === me && here.includes(e.actorId))));
    const target = last ? (last.actorId === me ? last.targetId : last.actorId) : here.find((id) => !sim.agents[id].asleep) || here[0];
    return { kind: 'talk', target, text: raw.replace(/^["“']+|["”']+$/g, '').trim() };
  }
  return { kind: 'do', text: raw };
}

function characterBlock(w, sim, id, playerId, t) {
  const c = w.charById.get(id);
  const f = c.fields || {};
  const a = sim.agents[id];
  const r = relationOf(a, playerId);
  const mems = scoreMemories(a.memories, { nowT: t, query: nameOf(w, playerId), top: 4 }).map((s) => clip(s.memory.text, 100));
  return [
    `${c.name}${f.occupation ? `, ${clip(f.occupation, 50)}` : ''}. ${clip(f.personality || c.summary, 220)}`,
    f.voice ? `Voice: ${clip(f.voice, 140)}` : '',
    f.appearance ? `Looks: ${clip(f.appearance, 140)}` : '',
    `Doing: ${a.activity || 'nothing much'}. Mood: ${a.mood || 'neutral'}. Wants: ${clip(a.goal || f.drives || 'nothing in particular', 120)}.`,
    f.secrets ? `Hides: ${clip(f.secrets, 120)}` : '',
    `Toward ${nameOf(w, playerId)}: ${feelingWords(r) || 'no strong feeling'}${r.note ? ` (${clip(r.note, 80)})` : ''}.`,
    mems.length ? `Remembers: ${mems.join('; ')}` : ''
  ].filter(Boolean).join('\n');
}

function playerBlock(w, sim, id) {
  const c = w.charById.get(id);
  const f = c.fields || {};
  return clip(`${c.name}${f.occupation ? `, ${f.occupation}` : ''}. ${f.appearance || c.summary || ''}`, 300);
}

function historyLines(w, sim, a, b) {
  return sim.log.filter((e) => e.type === 'talk' && ((e.actorId === a && e.targetId === b) || (e.actorId === b && e.targetId === a))).slice(-8).map((e) => clip(e.text, 200)).join('\n') || '(they have not spoken yet)';
}

function resolveTarget(w, sim, raw, pool) {
  if (!raw) return null;
  if (pool.includes(raw)) return raw;
  return (resolveEntry(pool.map((id) => w.charById.get(id)), raw) || {}).id || null;
}

/** Apply the player's action inside the tick (the `before` hook). Returns chat messages to mirror. */
async function applyPlayer(tc, act, useModel, out) {
  const { sim, w } = tc;
  const id = sim.playerId;
  const agent = sim.agents[id];
  const name = nameOf(w, id);
  const here = peopleHere(w, sim, id);
  const kind = act.kind;
  if (kind === 'wait') {
    applyEffects(agent, 'relax', tc.minutes, tc.needs);
    agent.activity = 'waiting';
    agent.activityId = 'relax';
    return;
  }
  if (kind === 'go') {
    const dest = act.target && w.locById.has(act.target) ? act.target : (resolveEntry(w.locs, act.target) || {}).id;
    if (!dest) throw new SimError('bad_action', 'Unknown place');
    if (dest === agent.locationId) throw new SimError('bad_action', `You are already at ${w.locById.get(dest).name}`);
    applyRulesAction(tc, id, travelAction(tc, id, dest, ''));
    out.messages.push(newMsg('player', `Go to ${w.locById.get(dest).name}.`, { inputMode: 'do', charId: id }));
    return;
  }
  if (kind === 'do') {
    const text = clip(String(act.text || '').trim(), 300).replace(/[.!]+$/, '');
    if (!text) throw new SimError('bad_action', 'Write what you do');
    const cls = classifyActivity(text);
    applyEffects(agent, cls === 'sleep' ? 'relax' : cls, tc.minutes, tc.needs);
    agent.activity = clip(text, 80);
    agent.activityId = cls === 'sleep' ? 'relax' : cls;
    const line = /^(i|you)\s/i.test(text) ? `${name}: ${text}.` : `${name} ${text}.`;
    record(tc, 'action', { actorId: id, locationId: agent.locationId, text: line }, 4);
    out.messages.push(newMsg('player', text, { inputMode: 'do', charId: id }));
    return;
  }
  if (kind === 'take') {
    const it = (w.items || []).find((x) => x.id === act.item || x.id === act.target);
    const st = it && sim.items[it.id];
    if (!st || st.locationId !== agent.locationId || st.ownerId === id) throw new SimError('bad_action', 'That is not here to take');
    const from = st.ownerId && sim.agents[st.ownerId] ? st.ownerId : null;
    st.ownerId = id;
    st.locationId = agent.locationId;
    const line = from ? `${name} takes ${it.name} from ${nameOf(w, from)}.` : `${name} picks up ${it.name}.`;
    if (from) shiftRelation(sim.agents[from], id, { affinity: -8, trust: -10, note: `took ${it.name} from me` }, 20);
    record(tc, 'action', { actorId: id, targetId: from, locationId: agent.locationId, text: line }, from ? 6 : 3);
    out.messages.push(newMsg('player', line, { inputMode: 'do', charId: id }));
    return;
  }
  if (kind === 'give') {
    const it = (w.items || []).find((x) => x.id === act.item);
    const st = it && sim.items[it.id];
    const to = resolveTarget(w, sim, act.target, here);
    if (!st || st.ownerId !== id) throw new SimError('bad_action', 'You do not carry that');
    if (!to) throw new SimError('bad_action', 'They are not here');
    st.ownerId = to;
    shiftRelation(sim.agents[to], id, { affinity: 5, trust: 4, note: `gave me ${it.name}` }, 20);
    const line = `${name} gives ${it.name} to ${nameOf(w, to)}.`;
    record(tc, 'action', { actorId: id, targetId: to, locationId: agent.locationId, text: line }, 5);
    out.messages.push(newMsg('player', line, { inputMode: 'do', charId: id }));
    return;
  }
  if (kind === 'talk') {
    const to = resolveTarget(w, sim, act.target, here);
    if (!to) throw new SimError('bad_action', act.target ? `${(w.charById.get(act.target) || {}).name || 'They'} ${w.charById.get(act.target) ? 'is' : 'are'} not here` : 'Nobody is here to talk to');
    const said = clip(String(act.text || '').trim(), 600) || 'Hello.';
    const other = sim.agents[to];
    record(tc, 'talk', { actorId: id, targetId: to, locationId: agent.locationId, text: `${name} to ${nameOf(w, to)}: "${said}"` }, 5);
    out.messages.push(newMsg('player', said, { inputMode: 'say', charId: id }));
    agent.activity = `talking with ${nameOf(w, to)}`;
    agent.activityId = 'socialise';
    applyEffects(agent, 'socialise', tc.minutes, tc.needs);
    let reply = '';
    let action = '';
    if (other.asleep) {
      reply = '';
      action = `${nameOf(w, to)} is asleep and does not answer.`;
      record(tc, 'action', { actorId: to, locationId: agent.locationId, text: action }, 1, { actorMemory: false });
    } else {
      let done = false;
      if (useModel) {
        const res = await callModel(tc, 'sim.reply', {
          world: worldLine(tc.project), time: tc.label, place: placeOf(w, agent.locationId, { midSentence: false }),
          character: characterBlock(w, sim, to, id, tc.t), player: playerBlock(w, sim, id), said, history: historyLines(w, sim, id, to)
        });
        if (res.value && String(res.value.reply || '').trim()) {
          const v = res.value;
          reply = clip(String(v.reply).trim(), 600);
          action = clip(String(v.action || '').trim(), 160);
          shiftRelation(other, id, { affinity: clamp(Number(v.affinity) || 0, -10, 10), trust: clamp(Number(v.trust) || 0, -10, 10), attraction: clamp(Number(v.attraction) || 0, -10, 10) }, 10);
          const mem = clip(String(v.memory || '').trim(), 240);
          const imp = clamp(Math.round(Number(v.importance) || 5), 1, 10);
          addMemory(other, { t: tc.t, kind: 'talk', text: mem || `${name} said to me: "${clip(said, 120)}"`, importance: imp });
          done = true;
        } else if (res.error) {
          record(tc, 'system', { text: `The reply could not be written (${clip((res.error && res.error.message) || 'error', 120)}), so ${nameOf(w, to)} answered on instinct.` }, 1, { actorMemory: false, witnesses: false });
        }
      }
      if (!done) {
        const r = relationOf(other, id);
        const tone = r.affinity >= 20 || r.attraction >= 30 ? 'warm' : r.affinity <= -20 ? 'cold' : 'neutral';
        const echo = clip(said.replace(/[.!?"]+$/g, ''), 60);
        const line = fillLine(tc.rng.pick(PLAYER_REPLIES[tone]), { name: nameOf(w, to), echo: echo.charAt(0).toUpperCase() + echo.slice(1) });
        const quote = /"([^"]+)"/.exec(line);
        reply = quote ? quote[1] : '';
        action = quote ? line.replace(/\s*"[^"]*"\s*/, ' ').trim() : line;
        shiftRelation(other, id, { affinity: tone === 'cold' ? -1 : 2 }, 10);
        addMemory(other, { t: tc.t, kind: 'talk', text: `${name} said to me: "${clip(said, 120)}"`, importance: 4 });
      }
      const text = reply ? `${nameOf(w, to)}: "${reply}"${action ? ` (${action.replace(/[.]+$/, '')})` : ''}` : action;
      record(tc, 'talk', { actorId: to, targetId: id, locationId: agent.locationId, text }, 4, { actorMemory: false });
      other.activity = `talking with ${name}`;
      other.activityId = 'socialise';
      applyEffects(other, 'socialise', tc.minutes, tc.needs);
      for (const x of [agent, other]) x.needs.social = clamp(x.needs.social + 8, 0, 100);
      out.held.push(to);
    }
    out.reply = { charId: to, name: nameOf(w, to), text: reply, action };
    out.messages.push(newMsg('character', reply ? `${reply}${action ? ` *${action.replace(/[.]+$/, '')}*` : ''}` : `*${action}*`, { charId: to }));
    return;
  }
  throw new SimError('bad_action', `Unknown action "${kind}"`);
}

/**
 * Model suggestions for the player's next move (sim.suggest; one user-initiated call, not capped)
 * checked against what is possible; rules mode or any failure gives playerOptions.
 * @returns {Promise<{ label, kind, target, text }[]>}
 */
export async function suggestPlayerActions(ctx, project, { signal } = {}) {
  const sim = needSim(project);
  const base = playerOptions(project);
  if (!ctx || typeof ctx.run !== 'function' || sim.settings.mode === 'rules') return base;
  const v = playerView(project);
  const w = buildWorld(project, sim);
  const tc = { ctx, project, sim, signal, calls: 0, noCap: true };
  const situation = `${v.name} at ${v.location ? v.location.name : 'somewhere'}, ${v.agent.activity || 'idle'}. ${v.here.length ? `Here: ${v.here.map((p) => `${p.name} (${p.activity}${p.feel ? `; ${p.feel} you` : ''})`).join(', ')}.` : 'Nobody else is here.'}`;
  const options = `Places: ${v.exits.map((x) => x.name).join(', ') || 'none'}. People: ${v.here.map((p) => p.name).join(', ') || 'none'}.${v.carrying.length ? ` Carrying: ${v.carrying.map((x) => x.name).join(', ')}.` : ''}`;
  const res = await callModel(tc, 'sim.suggest', { world: worldLine(project), time: v.time, player: v.name, situation, options });
  if (!Array.isArray(res.value) || !res.value.length) return base;
  const out = [];
  for (const s of res.value) {
    if (!s || typeof s !== 'object') continue;
    const kind = String(s.kind || '').toLowerCase().trim();
    const label = clip(String(s.label || '').trim(), 60);
    if (!label) continue;
    if (kind === 'go') {
      const id = (resolveEntry(v.exits.map((x) => w.locById.get(x.id)), s.target) || resolveEntry(w.locs, s.target) || {}).id;
      if (id && id !== (v.location && v.location.id)) out.push({ label, kind, target: id, text: '' });
    } else if (kind === 'talk') {
      const id = (resolveEntry(v.here.map((p) => w.charById.get(p.id)), s.target) || {}).id;
      if (id) out.push({ label, kind, target: id, text: clip(String(s.text || '').trim(), 300) });
    } else if (kind === 'wait') out.push({ label, kind, target: '', text: '' });
    else {
      const text = clip(String(s.text || s.label).trim(), 300);
      if (text) out.push({ label, kind: 'do', target: '', text });
    }
  }
  return out.length ? out.slice(0, 6) : base;
}

function playerSession(project, sim) {
  const sessions = project.play && Array.isArray(project.play.sessions) ? project.play.sessions : [];
  let s = sim.playerSessionId ? sessions.find((x) => x && x.id === sim.playerSessionId) : null;
  if (!s || s.playerId !== sim.playerId) {
    s = possess(project, sim.playerId);
    sim.playerSessionId = s.id;
  }
  return s;
}

/**
 * The player's turn in "Live in it": apply the action (go, talk, do, wait, give, take, or free text
 * that is parsed first), then run one tick around the player on the same budget (a reply counts as
 * one of the tick's 3 model calls). The people there react and remember; a talk gets a real reply
 * (sim.reply, or PLAYER_REPLIES in rules mode) and both lines are added to the player's play
 * session. Rate limit / abort roll everything back and throw SimPaused, like tickSim.
 * @param {object|null} ctx
 * @param {object} project
 * @param {{ kind: 'go'|'talk'|'do'|'wait'|'give'|'take'|'free', target?: string, item?: string, text?: string }} action
 * @param {{ signal?: AbortSignal, onEvent?: (ev: object) => void }} [opts]
 * @returns {Promise<{ events: object[], reply: { charId, name, text, action }|null, session: object|null }>}
 */
export async function playerTurn(ctx, project, action, { signal, onEvent } = {}) {
  const sim = needSim(project);
  const w = buildWorld(project, sim);
  playerAgent(sim, w);
  let act = action && typeof action === 'object' ? { ...action } : { kind: 'free', text: String(action || '') };
  if (act.kind === 'free' || !PLAYER_KINDS.includes(act.kind)) act = parsePlayerInput(project, act.text || '');
  const useModel = !!(ctx && typeof ctx.run === 'function') && sim.settings.mode !== 'rules';
  const out = { messages: [], reply: null, held: [] };
  const events = await runWorldTick(ctx, project, {
    signal, onEvent,
    before: async (tc) => {
      await applyPlayer(tc, act, useModel, out);
      // Whoever answered the player stays with them this tick.
      return { hold: out.held };
    }
  });
  let session = null;
  if (out.messages.length && (act.kind === 'talk' || sim.playerSessionId)) {
    session = playerSession(project, sim);
    session.messages.push(...out.messages);
    session.locationId = sim.agents[sim.playerId].locationId || session.locationId;
    session.updatedAt = new Date().toISOString();
  }
  return { events, reply: out.reply, session };
}

/**
 * The display name of a role ("Watch", "Live in it", "Play god"); the leader is named by the
 * world's scale when one is given ("CEO", "Mayor", "Ruler"...).
 */
export function roleName(role, scale) {
  if (role === 'lead' && scale) return leadTitle(scale);
  return (SIM_ROLES.find((r) => r.id === role) || {}).name || normalizeName(role);
}
