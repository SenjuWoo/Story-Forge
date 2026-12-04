// "Bring this picture to life" (0.3.0): the gallery viewer's panel with three ways to make any
// picture come alive:
//   1. Make it breathe and move: the living image (always), with "Sharper depth" when the picture
//      server is a ComfyUI with a depth node (core/images-depth.js);
//   2. Make it blink and talk: the talking portrait (ui/talking.js) on any picture, with painted
//      blink and talk frames where the image source can paint from a picture, and "Mark the face";
//   3. Make a short film of it: only when the image source has a video model (videoSupport).
// The viewer owns the stage; this module owns the overlay on it and the panel. docs/LIVING.md.

import { h, signal, Button, toast } from './kit.js';
import { makeLivingFrames, makeVideo } from './media.js';
import { livingFramesFor, linkedAsset, linkAsset, videoSupport, imageCaps } from '../core/images.js';
import { depthSupport, makeDepthMap } from '../core/images-depth.js';
import { talkingPortrait } from './talking.js';
import { markFace } from './living-marks.js';

/** What the talking portrait managed on this picture, in plain words. */
export function tierText(info) {
  if (!info || !info.tier) return 'Looking for a face...';
  if (info.tier === 'A') {
    const which = [info.frames.blink && 'blink', info.frames.talk && 'talk'].filter(Boolean).join(' and ');
    return `Painted ${which} frames blend in where the eyes and mouth change.${!info.frames.talk && info.boxes ? ' The mouth moves from the face it found.' : ''}`;
  }
  if (info.tier === 'B') {
    return info.face === 'marks'
      ? 'Face marked: the eyelids close and the mouth opens as it talks.'
      : 'Face found automatically: the eyelids close and the mouth opens as it talks. If they sit wrong, mark the face.';
  }
  return 'No face found: it breathes and sways, and swells as it talks. Mark the face to make it blink and talk.';
}

/**
 * The panel and the overlay for one gallery viewer.
 * @param {object} app
 * @param {{ project: object, over: HTMLElement, item: () => object|null, charOf: (it: object, meta: object) => object|null,
 *   metaOf: (it: object) => object, refresh: () => void, reapply: () => void }} opts
 *   over: the viewer's overlay element (hidden while the living image shows); refresh: re-render the
 *   panel; reapply: show the picture in the living image again (after a depth map arrived).
 * @returns {{ render(it: object, meta: object): HTMLElement|null, setMode(m: string): Promise<void>, reset(): void,
 *   readonly portrait: object|null, destroy(): void }}
 */
export function lifePanel(app, { project, over, item, charOf, metaOf, refresh, reapply }) {
  const mode = signal('picture');
  const tier = signal(null);
  const talking = signal(false);
  const videoOk = signal(false);
  const depthNode = signal(null);
  let portrait = null;
  let alive = true;
  const providerId = () => (app.settings.roles && app.settings.roles.image && app.settings.roles.image.providerId) || 'pollinations';
  if (imageCaps(providerId()).video) videoSupport(app.ctx).then((v) => alive && videoOk.set(!!v.ok), () => videoOk.set(false));
  if (providerId() === 'comfyui') depthSupport(app.ctx).then((d) => alive && depthNode.set(d.ok ? d.node : null), () => depthNode.set(null));

  const clear = () => {
    portrait?.destroy();
    portrait = null;
    over.replaceChildren();
    over.hidden = true;
  };

  // A character to paint frames for: the linked one, else a stand-in described by the prompt.
  const painter = (it, meta) => charOf(it, meta) || {
    id: '', type: 'character', name: 'This picture', summary: '', fields: { description: it.prompt || meta.prompt || it.caption || '' }
  };

  const setMode = async (next) => {
    const it = item();
    clear();
    mode.set(next);
    if (!it || next === 'picture') return;
    if (next === 'frames') {
      const meta = metaOf(it);
      tier.set(null);
      portrait = talkingPortrait(app, charOf(it, meta), {
        assetId: it.assetId, fit: 'contain', label: 'Blinking and talking', class: 'media-frames gv-talking',
        onInfo: (info) => tier.set(info)
      });
      if (talking.peek()) portrait.setSpeaking(true);
      over.appendChild(portrait.el);
    } else if (next === 'video') {
      const vid = linkedAsset(project, it.assetId, 'video');
      const url = vid ? await app.asset(vid) : null;
      if (!url || mode.peek() !== 'video') { if (!url) mode.set('picture'); return; }
      over.appendChild(h('video.media-video', { src: url, autoplay: true, loop: true, muted: true, playsinline: true, controls: true }));
    }
    over.hidden = false;
  };

  const makeFrames = async () => {
    const it = item();
    if (!it) return;
    const entry = painter(it, metaOf(it));
    const out = await makeLivingFrames(app, project, entry, { assetId: it.assetId });
    if (out) {
      toast(`${entry.id ? entry.name : 'The picture'} can blink and talk with painted frames now.`, { tone: 'ok' });
      refresh();
      setMode('frames');
    }
  };

  const makeClip = async () => {
    const it = item();
    if (!it) return;
    const id = await makeVideo(app, project, it.assetId, { prompt: it.prompt || '' });
    if (id) {
      refresh();
      setMode('video');
    }
  };

  const mark = async () => {
    const it = item();
    if (!it) return;
    const saved = await markFace(app, { assetId: it.assetId, project, entry: charOf(it, metaOf(it)) });
    if (saved === undefined) return;
    refresh();
    setMode('frames'); // show the result straight away
  };

  const makeDepth = async () => {
    const it = item();
    const node = depthNode.peek();
    if (!it || !node) return;
    const dataUrl = await app.asset(it.assetId);
    if (!dataUrl) { toast('That picture was not found.', { tone: 'warn' }); return; }
    let asset;
    try {
      asset = await app.task('Making a depth map', (signal, task) => makeDepthMap(app.ctx, {
        dataUrl, of: it.assetId, node, signal, onProgress: (p) => task.setStatus(p && p.processing ? 'Working' : '')
      }));
    } catch {
      return; // explained by app.task
    }
    if (!asset) return;
    const id = app.saveAsset(asset);
    linkAsset(project, it.assetId, 'depth', id);
    app.saveProject();
    toast('The picture moves with a real depth map now.', { tone: 'ok' });
    refresh();
    if (mode.peek() === 'picture') reapply();
  };

  const forgetDepth = () => {
    const it = item();
    if (!it) return;
    linkAsset(project, it.assetId, 'depth', null);
    app.saveProject();
    refresh();
    reapply();
  };

  const option = (cls, title, text, ...controls) => h('div.gv-life-opt', { class: cls },
    h('div.gv-life-opt-head', null, h('strong', null, title)),
    text ? h('p.gv-life-opt-text.dim', null, text) : null,
    h('div.gv-life-opt-actions', null, ...controls));

  const render = (it, meta) => {
    const now = mode.get();
    const info = tier.get();
    const canVideo = videoOk.get();
    const node = depthNode.get();
    const isPicture = /^image\//.test(meta.mime || 'image/');
    if (!isPicture) return null;
    const frames = livingFramesFor(project, it.assetId);
    const hasFrames = !!(frames.blink || frames.talk);
    const vid = linkedAsset(project, it.assetId, 'video');
    const depth = linkedAsset(project, it.assetId, 'depth');
    const canPaint = !!imageCaps(providerId()).img2img;
    return h('div.gv-life', null,
      h('span.gv-label', null, 'Bring this picture to life'),
      option('gv-life-breathe', 'Make it breathe and move',
        depth ? 'It moves with a depth map from the picture server.' : 'Parallax, breathing and light, on any picture.',
        Button({ label: 'Breathe and move', icon: 'sparkles', size: 'sm', variant: now === 'picture' ? 'primary' : 'ghost', class: 'gv-life-picture', onClick: () => setMode('picture') }),
        node ? Button({
          label: depth ? 'Depth map again' : 'Sharper depth', icon: 'layers', size: 'sm', class: 'gv-depth',
          title: `Ask the picture server for a depth map (${node.name}${node.verified ? '' : ', not tested with every version'}).`, onClick: makeDepth
        }) : null,
        depth ? Button({ label: 'Use the estimate', size: 'sm', variant: 'quiet', class: 'gv-depth-forget', onClick: forgetDepth }) : null),
      option('gv-life-talking', 'Make it blink and talk',
        now === 'frames' ? tierText(info) : hasFrames ? 'Painted blink and talk frames are ready.' : 'Eyes blink and the mouth moves as it speaks, on any picture of a face.',
        Button({ label: 'Blink and talk', icon: 'eye', size: 'sm', variant: now === 'frames' ? 'primary' : 'ghost', class: 'gv-life-frames', onClick: () => setMode('frames') }),
        now === 'frames' ? Button({
          label: 'Talk', icon: 'speech-bubble', size: 'sm', class: ['gv-life-talk', talking.peek() && 'is-on'].filter(Boolean).join(' '), title: 'Move the mouth while on',
          onClick: (e) => { const on = !talking.peek(); talking.set(on); e.currentTarget.classList.toggle('is-on', on); portrait?.setSpeaking(on); }
        }) : null,
        Button({ label: 'Mark the face', icon: 'user', size: 'sm', class: 'gv-mark', title: 'Show where the eyes and the mouth are', onClick: mark }),
        canPaint ? Button({ label: hasFrames ? 'Paint the frames again' : 'Paint blink and talk frames', icon: 'wand', size: 'sm', class: 'gv-frames', title: 'The image source paints closed eyes and an open mouth from this picture', onClick: makeFrames }) : null),
      canVideo || vid ? option('gv-life-film', 'Make a short film of it', 'A few seconds of real motion from the video model.',
        vid ? Button({ label: 'Play the film', icon: 'play', size: 'sm', variant: now === 'video' ? 'primary' : 'ghost', class: 'gv-life-video', onClick: () => setMode('video') }) : null,
        canVideo ? Button({ label: vid ? 'Make a new film' : 'Make a short film', icon: 'play', size: 'sm', class: 'gv-video', onClick: makeClip }) : null) : null);
  };

  return {
    render,
    setMode,
    reset() { clear(); mode.set('picture'); tier.set(null); },
    get mode() { return mode.peek(); },
    get portrait() { return portrait; },
    destroy() { alive = false; clear(); }
  };
}
