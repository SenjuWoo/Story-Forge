// Screenshot states for the Visual Novel view, used only with ?demo=1&shot=vn-... (visual QA).
// Paints placeholder backgrounds and busts on a canvas at runtime so screenshots show a real
// stage without an image provider. Never loaded outside demo shot mode.

import { sceneFromChapter, stageAt } from '../core/vn.js';
import { entriesOfType } from '../core/schema.js';
import { EXPRESSIONS } from '../data/index.js';

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const hsl = (h, s, l, a = 1) => `hsla(${h}, ${s}%, ${l}%, ${a})`;

/**
 * A moody placeholder background (dusk sky, roofline, a lamp glow, haze).
 * @param {number} hue
 * @param {number} [seed]
 * @returns {string} data URL (jpeg)
 */
export function paintBackdrop(hue, seed = 1) {
  const W = 1280, H = 720;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, hsl(hue + 200, 40, 8));
  sky.addColorStop(0.55, hsl(hue + 220, 35, 18));
  sky.addColorStop(0.75, hsl(hue + 10, 55, 30));
  sky.addColorStop(1, hsl(hue, 30, 6));
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  let x = seed * 9301 % 233280;
  const rnd = () => { x = (x * 9301 + 49297) % 233280; return x / 233280; };
  for (let i = 0; i < 90; i++) { g.fillStyle = hsl(40, 30, 90, rnd() * 0.6); g.fillRect(rnd() * W, rnd() * H * 0.45, 1.2, 1.2); }
  const moon = g.createRadialGradient(W * 0.72, H * 0.22, 4, W * 0.72, H * 0.22, 160);
  moon.addColorStop(0, hsl(45, 70, 88, 0.95));
  moon.addColorStop(0.12, hsl(45, 60, 75, 0.5));
  moon.addColorStop(1, hsl(45, 60, 60, 0));
  g.fillStyle = moon;
  g.fillRect(0, 0, W, H);
  for (let layer = 0; layer < 3; layer++) {
    g.fillStyle = hsl(hue + 220, 25, 4 + layer * 3);
    const base = H * (0.58 + layer * 0.12);
    g.beginPath();
    g.moveTo(0, H);
    let px = 0;
    while (px < W) {
      const w = 60 + rnd() * 140;
      const hgt = 40 + rnd() * (160 - layer * 40);
      g.lineTo(px, base - hgt * 0.6);
      g.lineTo(px + w * 0.5, base - hgt);
      g.lineTo(px + w, base - hgt * 0.6);
      px += w;
    }
    g.lineTo(W, H);
    g.closePath();
    g.fill();
    for (let i = 0; i < 14 - layer * 4; i++) { g.fillStyle = hsl(38, 90, 62, 0.55 + rnd() * 0.4); g.fillRect(rnd() * W, base - rnd() * 70, 5, 7); }
  }
  const lamp = g.createRadialGradient(W * 0.2, H * 0.7, 2, W * 0.2, H * 0.7, 260);
  lamp.addColorStop(0, hsl(30, 95, 60, 0.55));
  lamp.addColorStop(1, hsl(30, 95, 50, 0));
  g.fillStyle = lamp;
  g.fillRect(0, 0, W, H);
  const haze = g.createLinearGradient(0, H * 0.6, 0, H);
  haze.addColorStop(0, hsl(hue + 200, 20, 60, 0));
  haze.addColorStop(1, hsl(hue + 200, 20, 70, 0.18));
  g.fillStyle = haze;
  g.fillRect(0, 0, W, H);
  return c.toDataURL('image/jpeg', 0.86);
}

/**
 * A placeholder character bust on a transparent background: shoulders, head, hair, a face whose
 * mouth and brows follow the expression.
 * @param {number} hue clothing hue
 * @param {string} [expression]
 * @param {number} [hairHue]
 * @returns {string} data URL (png)
 */
export function paintBust(hue, expression = 'neutral', hairHue = 25) {
  const W = 600, H = 900;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  const skin = hsl(24, 45, 68);
  // torso
  const coat = g.createLinearGradient(0, 520, 0, H);
  coat.addColorStop(0, hsl(hue, 40, 34));
  coat.addColorStop(1, hsl(hue, 45, 14));
  g.fillStyle = coat;
  g.beginPath();
  g.moveTo(70, H);
  g.bezierCurveTo(80, 640, 170, 560, 300, 555);
  g.bezierCurveTo(430, 560, 520, 640, 530, H);
  g.closePath();
  g.fill();
  g.fillStyle = hsl(hue, 30, 22);
  g.beginPath(); g.moveTo(300, 560); g.lineTo(250, 700); g.lineTo(300, 760); g.lineTo(350, 700); g.closePath(); g.fill();
  // neck
  g.fillStyle = hsl(24, 40, 58);
  g.fillRect(262, 440, 76, 130);
  // hair back
  g.fillStyle = hsl(hairHue, 45, 18);
  g.beginPath(); g.ellipse(300, 330, 150, 190, 0, 0, Math.PI * 2); g.fill();
  g.fillRect(150, 330, 300, 230);
  // head
  g.fillStyle = skin;
  g.beginPath(); g.ellipse(300, 340, 112, 142, 0, 0, Math.PI * 2); g.fill();
  // fringe
  g.fillStyle = hsl(hairHue, 45, 20);
  g.beginPath();
  g.moveTo(180, 320); g.bezierCurveTo(190, 190, 410, 170, 425, 320);
  g.bezierCurveTo(380, 250, 300, 240, 250, 285); g.bezierCurveTo(230, 300, 205, 310, 180, 320);
  g.fill();
  // face
  const e = expression;
  g.strokeStyle = hsl(20, 30, 22);
  g.lineWidth = 6;
  g.lineCap = 'round';
  const brow = e === 'angry' ? 12 : e === 'sad' || e === 'afraid' ? -10 : e === 'surprised' ? -16 : 0;
  g.beginPath(); g.moveTo(240, 305 + brow); g.lineTo(285, 305 - brow * 0.4); g.stroke();
  g.beginPath(); g.moveTo(315, 305 - brow * 0.4); g.lineTo(360, 305 + brow); g.stroke();
  g.fillStyle = hsl(20, 30, 16);
  const eh = e === 'surprised' ? 14 : e === 'tired' || e === 'heated' || e === 'smug' ? 5 : 10;
  g.beginPath(); g.ellipse(262, 338, 11, eh, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(338, 338, 11, eh, 0, 0, Math.PI * 2); g.fill();
  if (e === 'flustered' || e === 'heated') {
    g.fillStyle = hsl(350, 70, 60, 0.35);
    g.beginPath(); g.ellipse(240, 380, 26, 12, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(360, 380, 26, 12, 0, 0, Math.PI * 2); g.fill();
  }
  g.strokeStyle = hsl(355, 35, 38);
  g.lineWidth = 6;
  g.beginPath();
  if (e === 'happy' || e === 'smug') { g.moveTo(268, 410); g.quadraticCurveTo(300, e === 'smug' ? 420 : 440, 334, 405); }
  else if (e === 'sad' || e === 'afraid') { g.moveTo(272, 425); g.quadraticCurveTo(300, 405, 328, 425); }
  else if (e === 'surprised') { g.ellipse(300, 420, 12, 16, 0, 0, Math.PI * 2); }
  else if (e === 'angry') { g.moveTo(272, 420); g.lineTo(328, 416); }
  else { g.moveTo(276, 418); g.quadraticCurveTo(300, 424, 324, 418); }
  g.stroke();
  // rim light
  const rim = g.createLinearGradient(0, 0, W, 0);
  rim.addColorStop(0, hsl(30, 90, 60, 0.18));
  rim.addColorStop(0.3, hsl(30, 90, 60, 0));
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = rim;
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'source-over';
  return c.toDataURL('image/png');
}

const asset = (app, dataUrl, mime, w, h) => app.saveAsset({ id: `ast_shot_${Math.random().toString(36).slice(2, 10)}`, kind: 'asset', mime, dataUrl, width: w, height: h, prompt: 'placeholder', provider: 'shot', createdAt: new Date().toISOString() });

/**
 * Give characters placeholder sprites (every expression) and portraits, and places backgrounds.
 * @param {object} app
 * @param {object} project
 * @param {{ chars?: number, places?: number, expressions?: boolean }} [opts]
 */
export function seedPictures(app, project, { chars = 4, places = 6, expressions = true } = {}) {
  const hues = [350, 210, 140, 45, 280, 180];
  entriesOfType(project, 'character').slice(0, chars).forEach((c, i) => {
    c.fields.expressions = c.fields.expressions || {};
    const list = expressions ? EXPRESSIONS.map((e) => e.id) : ['neutral'];
    for (const ex of list) c.fields.expressions[ex] = asset(app, paintBust(hues[i % hues.length], ex, 15 + i * 30), 'image/png', 600, 900);
    c.imageAssetId = c.fields.expressions.neutral;
  });
  entriesOfType(project, 'location').slice(0, places).forEach((l, i) => {
    l.imageAssetId = asset(app, paintBackdrop(hues[i % hues.length], i + 3), 'image/jpeg', 1280, 720);
  });
}

/**
 * Drive the VN view into a screenshot state.
 * @param {string} shot vn-line | vn-choice | vn-script | vn-backlog | vn-empty
 * @param {{ app: object, project: object, open: Function, jump: Function, openScript: Function, openBacklog: Function }} v
 */
export async function runShot(shot, v) {
  const { app, project } = v;
  if (shot === 'vn-empty') return;
  app.settings.ui.livingImages = false;
  app.settings.ui.typewriter = false;
  seedPictures(app, project);
  let scene = project.vn.scenes[0];
  if (!scene) scene = await sceneFromChapter(app.ctx, project, project.story.chapters[0].id, { lines: 18 });
  v.open(scene.id);
  const idx = (pred) => scene.lines.findIndex((l, i) => pred(l, stageAt(project, scene, i)));
  const sayTwo = idx((l, st) => l.type === 'say' && st.cast.length >= 2 && l.text.length > 30);
  const choice = scene.lines.findIndex((l) => l.type === 'choice');
  if (shot === 'vn-choice' && choice >= 0) v.jump(choice);
  else v.jump(sayTwo >= 0 ? sayTwo : 2);
  if (shot === 'vn-script') setTimeout(() => v.openScript(), 50);
  if (shot === 'vn-backlog') { v.jump(Math.max(sayTwo, choice - 1)); setTimeout(() => v.openBacklog(), 50); }
}
