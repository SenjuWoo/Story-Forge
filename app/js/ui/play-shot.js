// Screenshot states for the Play view, used only with ?demo=1&shot=play-... (visual QA).
// Never loaded outside demo shot mode.

import { startSession, playTurn } from '../core/play.js';
import { entriesOfType } from '../core/schema.js';
import { paintBackdrop, seedPictures } from './vn-shot.js';

/**
 * Drive the Play view into a screenshot state.
 * @param {string} shot play-new | play-chat | play-stage
 * @param {{ app: object, project: object, select: Function, newSession: Function, list: object, bump: Function, suggestions: object }} v
 */
export async function runShot(shot, v) {
  const { app, project } = v;
  app.settings.ui.livingImages = false;
  app.settings.ui.typewriter = false;
  seedPictures(app, project, { expressions: false });
  if (shot === 'play-new') { v.newSession(); return; }
  const chars = entriesOfType(project, 'character');
  const place = entriesOfType(project, 'location')[0];
  // A group of three answering in turn (0.3.0); play-stage shows it in the Stage layout.
  const s = await startSession(app.ctx, project, { mode: 'chat', castIds: chars.slice(0, 3).map((c) => c.id), locationId: place && place.id, persona: { name: 'Wren', description: '' }, title: 'Lanterns at the Gull', group: { order: 'list' } });
  if (shot === 'play-stage') s.live = { layout: 'stage' };
  await playTurn(app.ctx, project, s, { input: 'I shake the rain off my coat and take the stool nearest the fire', inputMode: 'do' });
  await playTurn(app.ctx, project, s, { input: 'Who keeps a lamp burning in the lighthouse, if nobody lives there?', inputMode: 'say' });
  const r = await playTurn(app.ctx, project, s, { input: 'Ask Tobias where he was the night the bell rang', inputMode: 'do' });
  r.reply.versions.push({ text: 'Tobias turned his cup a slow quarter turn. "Where I always am when the bell rings. Counting the boats that do not come back."', ts: new Date().toISOString(), model: 'demo' });
  r.reply.active = 1;
  r.reply.assetId = app.saveAsset({ id: 'ast_shot_scene', kind: 'asset', mime: 'image/jpeg', dataUrl: paintBackdrop(20, 7), width: 1280, height: 720, prompt: 'placeholder', provider: 'shot', createdAt: new Date().toISOString() });
  v.select(s.id);
  v.list.reset();
  v.list.render();
  v.bump();
  v.suggestions.set(['Ask Maren what they are hiding', 'Wait and watch the door', '"I saw the light myself, last night."']);
  setTimeout(() => { const log = document.querySelector('.play-log'); if (log) log.scrollTop = log.scrollHeight; }, 100);
}
