// Forge the missing people and places of a world from its premise before it starts (core/sim-fill.js).
import { toast } from './kit.js';
import { castNeed, worldPrompt, mergeForged } from '../core/sim-fill.js';

/**
 * Resolves true when the project has at least 2 characters and 1 place (forging them when needed),
 * false when it could not (no premise or title, stopped, failed; the error is already shown).
 */
export async function fillWorld(app, project, scale = 'town') {
  const need = castNeed(project);
  if (!need.chars && !need.places) return true;
  const line = worldPrompt(project, scale);
  if (!line) { toast('Give the story a premise or title first, or add 2 characters and a place.', { tone: 'info' }); return false; }
  const { forgeProject } = await import('../core/forge.js');
  let forged = null;
  try {
    forged = await app.task('Forging the people and places', (sig) => forgeProject(app.ctx, {
      premise: line, castCount: Math.max(2, need.chars), placeCount: Math.max(1, need.places),
      withLore: true, withOutline: false, withOpening: false, signal: sig
    }));
  } catch { return false; }
  if (!forged) return false;
  mergeForged(project, forged);
  const left = castNeed(project);
  if (left.chars || left.places) { toast('The forge came back short. Try again, or add people and places in the codex.', { tone: 'warn' }); return false; }
  return true;
}
