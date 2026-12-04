// "Mark the face" (0.3.0): drag three markers (the eyes and the mouth) onto a picture and set the
// eye size; the marks are stored per picture (`project.assetMarks[assetId]`) and beat automatic
// face finding, so any picture can blink and talk. A live preview shows the result before saving.
// docs/LIVING.md, "Mark the face".

import { h, Modal, Button, Slider, toast } from './kit.js';
import { assetMarksFor, setAssetMarks, marksFromFace, normMarks } from '../core/face.js';
import { pictureInfo, talkingPortrait } from './talking.js';

const DEFAULT_MARKS = { eyes: [[0.42, 0.36], [0.58, 0.36]], mouth: [0.5, 0.52], size: 0.06 };
const NAMES = ['Left eye', 'Right eye', 'Mouth'];

/**
 * Open the marking dialog for a picture.
 * @param {object} app
 * @param {{ assetId: string, project?: object, entry?: object|null, onSaved?: (marks: object|null) => void }} opts
 * @returns {Promise<object|null|undefined>} the saved marks, null when they were removed, undefined when cancelled
 */
export async function markFace(app, { assetId, project = app.project.peek(), entry = null, onSaved } = {}) {
  if (!assetId || !project) return undefined;
  const info = await pictureInfo(app, { assetId });
  if (!info) {
    toast('That picture was not found.', { tone: 'warn' });
    return undefined;
  }
  const had = assetMarksFor(project, assetId);
  const start = had || marksFromFace(info.face) || DEFAULT_MARKS;
  const pts = [start.eyes[0].slice(), start.eyes[1].slice(), start.mouth.slice()];
  let size = start.size;
  const aspect = info.width / Math.max(1, info.height);
  const current = () => normMarks({ eyes: [pts[0], pts[1]], mouth: pts[2], size });

  // The stage is the picture's own shape, so marker percentages are picture coordinates.
  const img = h('img.lm-img', { src: info.url, alt: '', draggable: false });
  const boxes = [h('div.lm-box.lm-box-eye'), h('div.lm-box.lm-box-eye'), h('div.lm-box.lm-box-mouth')];
  const markers = NAMES.map((name, i) => h('button.lm-mark', {
    type: 'button', 'aria-label': `${name}: drag, or use the arrow keys`, title: name, dataset: { which: String(i) }
  }, h('span.lm-mark-dot')));
  const stage = h('div.lm-stage', { dataset: { selftest: 'mark-stage' } }, img, ...boxes, ...markers);
  stage.style.aspectRatio = `${info.width} / ${info.height}`;
  stage.style.width = `min(100%, calc(56vh * ${aspect.toFixed(4)}))`;

  const place = () => {
    const m = current();
    pts.forEach((p, i) => { markers[i].style.left = `${p[0] * 100}%`; markers[i].style.top = `${p[1] * 100}%`; });
    if (!m) return;
    const ew = m.size, eh = m.size * 0.6 * aspect, mw = m.size * 1.35, mh = m.size * 0.42 * aspect;
    const put = (el, p, w, hh) => { Object.assign(el.style, { left: `${(p[0] - w / 2) * 100}%`, top: `${(p[1] - hh / 2) * 100}%`, width: `${w * 100}%`, height: `${hh * 100}%` }); };
    put(boxes[0], m.eyes[0], ew, eh);
    put(boxes[1], m.eyes[1], ew, eh);
    put(boxes[2], m.mouth, mw, mh);
  };

  // Preview: a talking portrait with the marks being placed.
  const previewBox = h('div.lm-preview');
  let preview = null;
  let talking = false;
  let rebuild = 0;
  const showPreview = () => {
    preview?.destroy();
    preview = talkingPortrait(app, entry, { assetId, marks: current(), frames: { blink: null, talk: null }, label: 'Preview' });
    previewBox.appendChild(preview.el);
    if (talking) preview.setSpeaking(true);
  };
  const later = () => { clearTimeout(rebuild); rebuild = setTimeout(showPreview, 180); };
  const talkBtn = Button({ label: 'Talk', icon: 'mic', size: 'sm', onClick: () => { talking = !talking; preview?.setSpeaking(talking); talkBtn.classList.toggle('is-active', talking); } });

  const toPicture = (e) => {
    const r = stage.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width))), Math.min(1, Math.max(0, (e.clientY - r.top) / Math.max(1, r.height)))];
  };
  markers.forEach((mk, i) => {
    mk.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      mk.setPointerCapture?.(e.pointerId);
      mk.classList.add('is-dragging');
      const move = (ev) => { pts[i] = toPicture(ev); place(); };
      const up = () => {
        mk.classList.remove('is-dragging');
        mk.removeEventListener('pointermove', move);
        mk.removeEventListener('pointerup', up);
        mk.removeEventListener('pointercancel', up);
        later();
      };
      mk.addEventListener('pointermove', move);
      mk.addEventListener('pointerup', up);
      mk.addEventListener('pointercancel', up);
    });
    mk.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.02 : 0.004;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!d) return;
      e.preventDefault();
      pts[i] = [Math.min(1, Math.max(0, pts[i][0] + d[0])), Math.min(1, Math.max(0, pts[i][1] + d[1]))];
      place();
      later();
    });
  });
  // A click on the picture moves the nearest marker there.
  stage.addEventListener('click', (e) => {
    if (e.target.closest('.lm-mark')) return;
    const p = toPicture(e);
    let best = 0, bd = Infinity;
    pts.forEach((q, i) => { const d = Math.hypot((q[0] - p[0]) * aspect, q[1] - p[1]); if (d < bd) { bd = d; best = i; } });
    pts[best] = p;
    place();
    later();
  });

  const sizeSlider = Slider({
    value: Math.round(size * 1000), min: 10, max: 250, step: 1, ariaLabel: 'Eye size',
    format: (v) => `${(v / 10).toFixed(1)} %`,
    onChange: (v) => { size = Number(v) / 1000; place(); later(); }
  });

  const body = h('div.lm', null,
    h('p.lm-help', null, 'Drag the three markers onto the eyes and the middle of the mouth, then set the eye size so each box covers one eye. A click on the picture moves the nearest marker.'),
    h('div.lm-row', null,
      stage,
      h('div.lm-side', null,
        previewBox,
        h('div.lm-side-actions', null,
          Button({ label: 'Blink', icon: 'eye', size: 'sm', onClick: () => preview?.blink() }),
          talkBtn),
        h('label.lm-size', null, h('span', null, 'Eye size'), sizeSlider))));

  place();
  showPreview();

  return new Promise((resolve) => {
    let result;
    const actions = [];
    if (had) actions.push({ label: 'Forget the marks', variant: 'quiet', onClick: () => { result = null; } });
    actions.push({ label: 'Cancel', variant: 'quiet', onClick: () => { result = undefined; } });
    actions.push({ label: 'Save', variant: 'primary', autofocus: true, onClick: () => { result = current(); } });
    Modal({
      title: 'Mark the face', body, size: 'lg', class: 'lm-modal', actions,
      onClose: () => {
        clearTimeout(rebuild);
        preview?.destroy();
        if (result !== undefined) {
          const saved = setAssetMarks(project, assetId, result);
          app.saveProject();
          app.emit('marks:changed', { assetId, marks: saved });
          toast(saved ? 'Face marked. The picture blinks and talks with these marks now.' : 'Marks removed. The face is found automatically again.', { tone: 'info' });
          try { onSaved?.(saved); } catch { /* listener */ }
        }
        resolve(result);
      }
    });
  });
}
