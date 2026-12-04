// "Animate scenes" set to "Living + clips" (docs/AUDIO.md): a fresh scene picture in Play is also
// turned into a short picture-to-video clip that loops in place of the still. The default, "Living",
// makes no clip (the living picture and its scene beats do the moving, ui/play-beats.js); clips only
// where the image source can make videos (videoSupport). The clip waits behind every other GPU job (priority -1)
// and is linked to the still (`project.assetLinks[stillId].video`), so it is made once.

import { h } from './kit.js';
import { videoSupport, generateVideo, linkAsset, linkedAsset } from '../core/images.js';
import { soundSettings } from '../core/sound-settings.js';

const hosts = new Map();    // stillId -> Set of elements showing that still
const pending = new Map();  // stillId -> running job

const wanted = (app) => soundSettings(app.settings).animate === 'video' && !(app.settings.ui && app.settings.ui.reduceMotion);

function detach(host) {
  for (const el of host.querySelectorAll(':scope > .scene-motion')) {
    if (typeof el.pause === 'function') el.pause();
    el.remove();
  }
}

async function attach(app, project, stillId, host) {
  const videoId = linkedAsset(project, stillId, 'video');
  if (!wanted(app) || !videoId) { detach(host); return; }
  if (host.querySelector(':scope > .scene-motion')) return;
  const url = await app.asset(videoId);
  if (!url || !host.isConnected || !wanted(app) || host.querySelector(':scope > .scene-motion')) return;
  // Animated webp/gif from SwarmUI is a picture; webm/mp4 is a video.
  const el = /^data:image\//.test(url)
    ? h('img.scene-motion', { src: url, alt: '', draggable: false })
    : h('video.scene-motion', { src: url, autoplay: true, loop: true, playsinline: true, 'aria-hidden': 'true' });
  if (el.tagName === 'VIDEO') {
    el.muted = true;
    el.play().catch(() => { /* shown paused until the page is clicked */ });
  }
  host.appendChild(el);
  host.classList.add('has-motion');
}

/**
 * Show the still's clip over `host` when one exists and "Animate scenes" makes clips; follows the setting.
 * @returns {() => void} cleanup
 */
export function sceneMotion(app, project, stillId, host) {
  if (!stillId || !host) return () => {};
  if (!hosts.has(stillId)) hosts.set(stillId, new Set());
  hosts.get(stillId).add(host);
  attach(app, project, stillId, host).catch(() => {});
  const off = app.on('settings:changed', () => attach(app, project, stillId, host).catch(() => {}));
  return () => {
    off();
    detach(host);
    const set = hosts.get(stillId);
    if (set) { set.delete(host); if (!set.size) hosts.delete(stillId); }
  };
}

/**
 * Queue a clip for a fresh scene picture when "Animate scenes" is "Living + clips" and the image source can.
 * Quiet: no toast when it cannot (Settings > Interface > Sound shows why).
 * @returns {Promise<string|null>} the video asset id, or null
 */
export async function animateScene(app, project, stillId, { prompt = '' } = {}) {
  if (!stillId || soundSettings(app.settings).animate !== 'video') return null;
  const have = linkedAsset(project, stillId, 'video');
  if (have) return have;
  if (pending.has(stillId)) return pending.get(stillId);
  const job = (async () => {
    const v = await videoSupport(app.ctx).catch(() => ({ ok: false }));
    if (!v.ok) return null;
    const dataUrl = await app.asset(stillId);
    if (!dataUrl) return null;
    const asset = await app.task('Animating the scene', (signal) => generateVideo(app.ctx, {
      init: { assetId: stillId, dataUrl }, prompt: prompt || 'subtle natural motion, breathing, hair and cloth moving, gentle camera drift', signal, gpuPriority: -1
    }), { silent: true }).catch(() => null);
    if (!asset) return null;
    const id = app.saveAsset(asset);
    linkAsset(project, stillId, 'video', id);
    app.saveProject();
    for (const host of hosts.get(stillId) || []) attach(app, project, stillId, host).catch(() => {});
    return id;
  })();
  pending.set(stillId, job);
  job.finally(() => pending.delete(stillId)).catch(() => {});
  return job;
}
