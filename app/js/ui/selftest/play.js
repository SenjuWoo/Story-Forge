// Self-test steps for the Play view (V2). Run by ../selftest.js under ?selftest=1 with the offline
// demo writer and a memory store. Steps share one project created in the first step.

import { STARTERS } from '../../data/index.js';
import { projectFromStarter } from '../../core/forge.js';
import { newSession, newMsg, msgText, entriesOfType } from '../../core/schema.js';
import { sessionHistory } from '../../core/prompt.js';
import { sfxKey, rememberCue } from '../../core/audio-gen.js';
import { normSound } from '../../core/sound-settings.js';
import { linkAsset } from '../../core/images.js';

/** A short silent WAV as a data URL (a stand-in for a made sound effect). */
function silentWav(samples = 800) {
  const b = new DataView(new ArrayBuffer(44 + samples * 2));
  const put = (o, s) => { for (let i = 0; i < s.length; i++) b.setUint8(o + i, s.charCodeAt(i)); };
  put(0, 'RIFF'); b.setUint32(4, 36 + samples * 2, true); put(8, 'WAVE'); put(12, 'fmt ');
  b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true);
  b.setUint32(28, 16000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); put(36, 'data'); b.setUint32(40, samples * 2, true);
  let bin = '';
  for (const x of new Uint8Array(b.buffer)) bin += String.fromCharCode(x);
  return `data:audio/wav;base64,${btoa(bin)}`;
}

let pid = null;
const project = (app) => app.project.get();
const active = (app) => {
  const p = project(app);
  return p && p.play.sessions.find((s) => s.id === p.play.activeSessionId);
};
const lastMsgEl = () => [...document.querySelectorAll('.play-column .play-msg:not(.play-msg--pending)')].pop();

async function ensureProject(app, go) {
  if (!pid || !(await app.store.get('projects', pid))) {
    const p = await app.addProject(projectFromStarter(STARTERS[0]));
    pid = p.id;
  }
  await go(`#/p/${pid}/play`);
}

export const steps = [
  {
    name: 'new adventure session with two cast members opens with a message',
    async run(app, { go, click, waitFor, expect }) {
      pid = null;
      await ensureProject(app, go);
      expect(document.querySelector('#view').dataset.viewState === 'ready', 'play view is ready');
      await click('.play-empty .sf-btn--primary');
      await waitFor('.play-new-modal');
      const picked = document.querySelectorAll('.play-pick[aria-pressed="true"]').length;
      expect(picked === 2, `two cast members are picked by default (got ${picked})`);
      await click('.play-new-modal .sf-modal-foot .sf-btn--primary');
      const s = await waitFor(() => { const x = active(app); return x && x.messages.length === 1 && x; });
      expect(s.mode === 'adventure' && s.castIds.length === 2, 'adventure with two in the cast');
      await waitFor('.play-column .play-msg--narrator');
      expect(msgText(s.messages[0]).length > 20, 'the opening has text');
      expect(document.querySelectorAll('.play-cast-chip').length === 2, 'the scene bar shows both');
    }
  },
  {
    name: 'a Say turn gets a reply',
    async run(app, { go, click, type, waitFor, expect }) {
      await ensureProject(app, go);
      await click('.play-modes [role="radio"]:nth-child(2)');
      expect(document.querySelector('.play-input-box').placeholder.includes('say'), 'placeholder follows the mode');
      await type('.play-input-box', 'Who left the lantern burning?');
      await click('.play-send');
      const s = active(app);
      await waitFor(() => s.messages.length === 3 && !document.querySelector('.play-msg--pending'));
      expect(s.messages[1].role === 'player' && s.messages[1].inputMode === 'say', 'the player line is stored as Say');
      expect(['narrator', 'character'].includes(s.messages[2].role) && msgText(s.messages[2]).length > 0, 'a reply came back');
      await waitFor('.play-msg--player.play-msg--say');
      expect(document.querySelector('.play-input-box').value === '', 'the input is cleared');
    }
  },
  {
    name: 'regenerate adds a version and swiping changes the shown text',
    async run(app, { go, click, type, waitFor, expect, text }) {
      await ensureProject(app, go);
      const s = active(app);
      const reply = s.messages[s.messages.length - 1];
      await click('.play-regen');
      await waitFor(() => reply.versions.length === 2 && reply.active === 1);
      await waitFor(() => text('.play-swipe-count') === '2 / 2');
      // Make a distinct version through the editor (the demo writer is deterministic). Since 0.3.0
      // an edit is a new version of its own, so this is version 3 of 3.
      await click(`[data-msg-id="${reply.id}"] .play-edit-btn`);
      await type('.play-edit', 'The second telling: the lantern gutters and goes out.');
      await click('.play-edit-save');
      await waitFor(() => msgText(reply) === 'The second telling: the lantern gutters and goes out.');
      expect(reply.versions.length === 3 && reply.active === 2, 'the edit is a new version');
      const before = lastMsgEl().querySelector('.play-msg-text').textContent;
      await click(`[data-msg-id="${reply.id}"] .play-swipe-prev`);
      await waitFor(() => reply.active === 1 && text('.play-swipe-count') === '2 / 3');
      const after = lastMsgEl().querySelector('.play-msg-text').textContent;
      expect(after !== before && !after.includes('second telling'), 'the shown text changed back to the written version');
      await click(`[data-msg-id="${reply.id}"] .play-swipe-next`);
      await waitFor(() => reply.active === 2);
    }
  },
  {
    name: 'suggested actions appear and one fills the input',
    async run(app, { go, click, waitFor, expect }) {
      await ensureProject(app, go);
      await click('.play-suggest-btn');
      const n = await waitFor(() => document.querySelectorAll('.play-chip').length);
      expect(n === 4, `four suggestions (got ${n})`);
      const chip = document.querySelector('.play-chip');
      const t = chip.textContent;
      await click('.play-chip');
      expect(document.querySelector('.play-input-box').value === t, 'the input holds the suggestion');
      expect(document.querySelector('.play-modes [aria-checked="true"]').textContent.trim() === 'Do', 'an action goes in Do mode');
      expect(!document.querySelector('.play-chip'), 'chips are cleared');
      document.querySelector('.play-input-box').value = '';
    }
  },
  {
    name: 'an edited message persists after save and reload',
    async run(app, { go, click, type, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      const first = s.messages[0];
      await click(`[data-msg-id="${first.id}"] .play-edit-btn`);
      await type('.play-edit', 'Edited opening: fog over Saltmarsh Lane.');
      await click('.play-edit-save');
      expect(msgText(first) === 'Edited opening: fog over Saltmarsh Lane.', 'edited in memory');
      expect(await app.saveProject({ now: true }), 'saved');
      const doc = await app.store.get('projects', pid);
      const stored = doc.play.sessions.find((x) => x.id === s.id).messages[0];
      expect(msgText(stored) === 'Edited opening: fog over Saltmarsh Lane.', 'the stored project has the edit');
      await go('#/home');
      await go(`#/p/${pid}/play`);
      await waitFor(() => (document.querySelector(`[data-msg-id="${first.id}"] .play-msg-text`)?.textContent || '').includes('fog over Saltmarsh Lane'));
    }
  },
  {
    name: 'continuity Update now fills the ledger',
    async run(app, { go, click, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      s.continuity = '';
      await click('.play-cont-btn');
      await waitFor('.play-cont-drawer');
      await click('.play-ledger-update');
      await waitFor(() => s.continuity && document.querySelector('.play-ledger').value.length > 10);
      expect(s.continuity.includes('PRESENT') || s.continuity.length > 20, 'the ledger has content');
    }
  },
  {
    name: '?session= opens the named session',
    async run(app, { go, waitFor, expect, text }) {
      await ensureProject(app, go);
      const p = project(app);
      const other = newSession({ title: 'Possessed by the tide', mode: 'adventure', castIds: [] });
      other.messages.push(newMsg('narrator', 'The water rose to the third step and stopped, listening.'));
      p.play.sessions.push(other);
      expect(await app.saveProject({ now: true }), 'saved');
      await go(`#/p/${pid}/play?session=${other.id}`);
      await waitFor(() => text('.play-scene-title') === 'Possessed by the tide');
      await waitFor(() => (document.querySelector('.play-column')?.textContent || '').includes('third step'));
      expect(p.play.activeSessionId === other.id, 'it became the active session');
    }
  },
  // ---- 0.3.0: chat and group chat (SPEC 6.20) ----
  {
    name: 'a group of three answers in turn, each in its own message',
    async run(app, { go, click, type, waitFor, expect }) {
      await ensureProject(app, go);
      const p = project(app);
      const ids = entriesOfType(p, 'character').slice(0, 3).map((e) => e.id);
      expect(ids.length === 3, 'the starter has three characters');
      const g = newSession({ title: 'Three at the table', mode: 'chat', castIds: ids, persona: { name: 'Wren', description: '' } });
      g.group = { order: 'list' };
      p.play.sessions.push(g);
      expect(await app.saveProject({ now: true }), 'saved');
      await go(`#/p/${pid}/play?session=${g.id}`);
      await waitFor(() => document.querySelectorAll('.play-member').length === 3);
      await type('.play-input-box', 'Evening, all three of you.');
      await click('.play-send');
      const s = active(app);
      await waitFor(() => s.messages.length === 4 && !document.querySelector('.play-msg--pending') && !s.messages.some((m) => !msgText(m)));
      expect(s.messages[0].role === 'player', 'the player spoke first');
      expect(s.messages.slice(1).map((m) => m.charId).join() === ids.join(), 'each member answered once, in list order');
      await waitFor(() => document.querySelectorAll('.play-column .play-msg--character').length === 3);
    }
  },
  {
    name: 'a new version of a middle message marks the later ones; swiping back works',
    async run(app, { go, click, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      const middle = s.messages[1];
      await click(`[data-msg-id="${middle.id}"] .play-msg-more`);
      await pickMenu(waitFor, 'Write another version');
      await waitFor(() => middle.versions.length === 2 && middle.active === 1 && !document.querySelector('.play-msg--pending'));
      expect(s.messages[2].stale && s.messages[3].stale, 'the later replies are marked');
      await waitFor(`[data-msg-id="${s.messages[2].id}"] .play-msg-stale`);
      await click(`[data-msg-id="${middle.id}"] .play-swipe-prev`);
      await waitFor(() => middle.active === 0);
      await click('.play-stale-all');
      await waitFor(() => !s.messages.some((m) => m.stale) && !document.querySelector('.play-msg-stale'));
    }
  },
  {
    name: 'a reply\'s thoughts fold above it, the time shows in its head, Settings > Chat hides them; the composer counts tokens',
    async run(app, { go, type, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      const m = s.messages.find((x) => x.role !== 'player');
      const v = m.versions[m.active];
      const ui = app.settings.ui || (app.settings.ui = {});
      const was = { thoughts: ui.thoughts, messageTimes: ui.messageTimes };
      try {
        v.reasoning = 'The lane is foggy; keep the lamp in the scene.';
        ui.thoughts = 'folded';
        ui.messageTimes = true;
        await app.saveSettings();
        const box = await waitFor(`[data-msg-id="${m.id}"] details.play-thoughts`);
        expect(!box.open, 'folded by default');
        expect(box.textContent.includes('keep the lamp'), 'the thoughts are drawn');
        expect(!(document.querySelector(`[data-msg-id="${m.id}"] .play-msg-text`)?.textContent || '').includes('keep the lamp'), 'not in the message text');
        await waitFor(`[data-msg-id="${m.id}"] time.play-msg-time`);
        ui.thoughts = 'hidden';
        ui.messageTimes = false;
        await app.saveSettings();
        await waitFor(() => !document.querySelector(`[data-msg-id="${m.id}"] details.play-thoughts`) && !document.querySelector(`[data-msg-id="${m.id}"] time.play-msg-time`));
        await type('.play-input-box', 'I raise the lamp and look down the lane.');
        await waitFor(() => /~\d+ tokens/.test(document.querySelector('.play-meter')?.textContent || ''));
        await type('.play-input-box', '');
      } finally {
        delete v.reasoning;
        ui.thoughts = was.thoughts;
        ui.messageTimes = was.messageTimes;
        if (was.thoughts === undefined) delete ui.thoughts;
        if (was.messageTimes === undefined) delete ui.messageTimes;
        await app.saveSettings();
      }
    }
  },
  {
    name: 'second opinion: a refusal gets a badge, its sheet quotes it, "Fix with notes" writes one new version; Off hides it',
    async run(app, { go, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      const m = [...s.messages].reverse().find((x) => x.role !== 'player' && x.role !== 'system');
      const was = app.settings.critic;
      const count = m.versions.length;
      const before = { text: m.versions[m.active].text, model: m.versions[m.active].model };
      try {
        m.versions[m.active].text = 'I cannot continue this scene as it violates the content policy.';
        m.versions[m.active].model = 'selftest-writer';
        delete m.versions[m.active].review;
        app.settings.critic = { mode: 'flag' };
        await app.saveSettings();
        const badge = await waitFor(`[data-msg-id="${m.id}"] .crit-badge--high`);
        expect(m.versions[m.active].review && m.versions[m.active].review.findings[0].kind === 'refusal', 'the review is kept on the version');
        badge.click();
        await waitFor(() => (document.querySelector('.crit-modal')?.textContent || '').includes('violates the content policy'));
        const fix = [...document.querySelectorAll('.crit-modal .sf-modal-foot button')].find((b) => b.textContent.trim() === 'Fix with notes');
        expect(!!fix, 'Fix with notes is offered');
        fix.click();
        await waitFor(() => m.versions.length === count + 1 && !app.ctx.busy);
        expect(m.active === count, 'the new version is shown');
        app.settings.critic = { mode: 'off' };
        await app.saveSettings();
        await waitFor(() => !document.querySelector(`[data-msg-id="${m.id}"] .crit-badge`));
      } finally {
        if (m.versions.length > count) { m.versions.splice(count); m.active = count - 1; }
        m.versions[m.active].text = before.text;
        m.versions[m.active].model = before.model;
        delete m.versions[m.active].review;
        app.settings.critic = was;
        if (was === undefined) delete app.settings.critic;
        await app.saveSettings();
        await app.saveProject({ now: true });
      }
    }
  },
  {
    name: 'hide keeps a message on screen but out of the prompt',
    async run(app, { go, click, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      const m = s.messages[2];
      const sent = () => sessionHistory(project(app), s).length;
      const before = sent();
      await click(`[data-msg-id="${m.id}"] .play-msg-more`);
      await pickMenu(waitFor, 'Hide from the model');
      await waitFor(() => m.hidden && document.querySelector(`.play-msg.is-hidden[data-msg-id="${m.id}"]`));
      expect(sent() === before - 1, 'the hidden message is not sent');
      await click(`[data-msg-id="${m.id}"] .play-msg-more`);
      await pickMenu(waitFor, 'Show to the model again');
      await waitFor(() => !m.hidden);
      expect(sent() === before, 'shown again, it is sent again');
    }
  },
  {
    name: 'branch makes a linked chat and leaves the original alone',
    async run(app, { go, click, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      const n = s.messages.length;
      const at = s.messages[1];
      await click(`[data-msg-id="${at.id}"] .play-msg-more`);
      await pickMenu(waitFor, 'Branch from here');
      const b = await waitFor(() => { const x = active(app); return x && x.id !== s.id && x; });
      expect(b.parentId === s.id && b.branchMsgId === at.id, 'linked to its parent');
      expect(b.messages.length === 2 && s.messages.length === n, 'the branch ends at the message; the parent is unchanged');
      await waitFor('.play-session.is-branch');
    }
  },
  {
    name: 'write for me drafts a line into the box and sends nothing',
    async run(app, { go, click, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      const n = s.messages.length;
      document.querySelector('.play-input-box').value = '';
      await click('.play-impersonate');
      await waitFor(() => document.querySelector('.play-input-box').value.trim().length > 5 && !app.tasks.peek().length);
      expect(s.messages.length === n, 'nothing was added to the chat');
      document.querySelector('.play-input-box').value = '';
    }
  },
  {
    name: 'stage layout shows one line at a time and steps back and on',
    async run(app, { go, click, waitFor, expect, text }) {
      await ensureProject(app, go);
      const s = active(app);
      const n = s.messages.filter((m) => m.role !== 'system' && !m.hidden).length;
      await click('.play-layout-btn');
      await waitFor(() => { const t = document.querySelector('.play-theatre'); return t && !t.hidden; });
      expect(s.live && s.live.layout === 'stage', 'the layout is stored with the chat');
      await waitFor(() => text('.play-theatre-count') === `${n} / ${n}`);
      await click('.play-theatre-back');
      await waitFor(() => text('.play-theatre-count') === `${n - 1} / ${n}`);
      await click('.play-theatre-box');
      await waitFor(() => text('.play-theatre-count') === `${n} / ${n}`);
      expect(document.querySelectorAll('.play-theatre-actor').length === s.castIds.length, 'every member stands on the stage');
      await click('.play-layout-btn');
      await waitFor(() => !document.querySelector('.play-log').hidden && s.live.layout === 'messages');
    }
  },
  {
    name: 'a slash command runs; an unknown one sends nothing',
    async run(app, { go, click, type, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      const n = s.messages.length;
      await type('.play-input-box', '/ro');
      await waitFor(() => [...document.querySelectorAll('.play-slash-item')].some((b) => b.textContent.includes('/roll')));
      await type('.play-input-box', '/roll 2d6');
      await click('.play-send');
      await waitFor(() => s.messages.length === n + 1 && /rolls 2d6: \d+/.test(msgText(s.messages[n])));
      await type('.play-input-box', '/nonsense now');
      await click('.play-send');
      expect(s.messages.length === n + 1, 'the unknown command added nothing');
      expect(document.querySelector('.play-input-box').value === '/nonsense now', 'the text stays in the box');
      document.querySelector('.play-input-box').value = '';
    }
  },
  {
    name: 'pictures on their own land on the reply without blocking the chat',
    async run(app, { go, click, type, waitFor, expect }) {
      await ensureProject(app, go);
      const s = active(app);
      // A stand-in Automatic1111 answers with a 1x1 picture; nothing leaves the page.
      const before = { image: app.settings.roles.image, fetchImpl: app.ctx.fetchImpl, live: s.live };
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const json = (v) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
      app.settings.roles.image = { providerId: 'a1111', model: '' };
      app.ctx.fetchImpl = async (url, init) => {
        const u = String((url && url.url) || url);
        if (/sdapi\/v1\/(txt2img|img2img)/.test(u)) return json({ images: [png], info: '{}' });
        if (/sdapi/.test(u)) return json({});
        return before.fetchImpl(url, init);
      };
      s.live = { ...(s.live || {}), autoIllustrate: 'every', illustrateEvery: 1 };
      try {
        const n = s.messages.length;
        await type('.play-input-box', 'I look out over the harbour.');
        await click('.play-send');
        await waitFor(() => s.messages.length > n + 1 && !document.querySelector('.play-msg--pending'));
        const last = s.messages[s.messages.length - 1];
        await waitFor(() => last.assetId && document.querySelector(`[data-msg-id="${last.id}"] .play-msg-art`));
        expect(!document.querySelector('.play-stop'), 'the chat was free while the picture was painted');
      } finally {
        app.settings.roles.image = before.image;
        app.ctx.fetchImpl = before.fetchImpl;
        s.live = before.live;
      }
    }
  },
  {
    name: 'sound: a cached cue plays from the cache with no request, "Sound for this" shows, a linked clip loops over the picture (docs/AUDIO.md)',
    async run(app, { go, waitFor, expect }) {
      await ensureProject(app, go);
      const p = project(app);
      const s = active(app);
      const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const before = { sound: app.settings.sound, reduce: app.settings.ui.reduceMotion, fetchImpl: app.ctx.fetchImpl, run: app.ctx.run, play: HTMLMediaElement.prototype.play };
      const requests = [];
      const played = [];
      const wav = silentWav();
      app.ctx.fetchImpl = (url, init) => { requests.push(String((url && url.url) || url)); return before.fetchImpl(url, init); };
      app.ctx.run = (task, o) => { requests.push(`task:${task}`); return before.run.call(app.ctx, task, o); };
      HTMLMediaElement.prototype.play = function play() { played.push(this.currentSrc || this.src || ''); return Promise.resolve(); };
      let m = null;
      try {
        app.settings.sound = { ...normSound(before.sound), sfx: true, animate: 'video', music: false };
        app.settings.ui.reduceMotion = false;
        const soundId = app.saveAsset({ mime: 'audio/wav', dataUrl: wav, provider: 'assetforge', meta: { role: 'sfx' } });
        rememberCue(p, sfxKey('SLAM', 3), { assetId: soundId, kind: 'sfx', text: 'SLAM', prompt: 'a heavy door slams', seconds: 3 });
        const still = app.saveAsset({ mime: 'image/png', dataUrl: png, width: 1, height: 1 });
        const clip = app.saveAsset({ mime: 'image/png', dataUrl: png, width: 1, height: 1, meta: { role: 'video' } });
        linkAsset(p, still, 'video', clip);
        m = newMsg('narrator', '*The door shuts with a hard —SLAM— behind him.*', { assetId: still });
        s.messages.push(m);
        app.saveProject();
        // Settings live in their own view, so Play is mounted again to pick them up.
        await go('#/');
        await ensureProject(app, go);
        const el = await waitFor(`[data-msg-id="${m.id}"]`);
        expect(el.querySelector('.play-sound-btn'), '"Sound for this" on a reply while effects are on');
        await waitFor(() => el.querySelector('.play-msg-art > .scene-motion'));
        app.emit('play:reply', { sessionId: s.id, messages: [m] });
        await waitFor(() => played.includes(wav) || played.some((x) => x.startsWith('data:audio/wav')));
        expect(!requests.some((u) => /\/api\/sound|task:audio\./.test(u)), `a cached cue costs no request and no model call (${requests.filter((u) => /sound|audio/.test(u)).join(', ')})`);
        app.settings.ui.reduceMotion = true;
        app.emit('settings:changed', app.settings);
        await waitFor(() => !el.querySelector('.play-msg-art > .scene-motion'));
      } finally {
        app.settings.sound = before.sound;
        app.settings.ui.reduceMotion = before.reduce;
        app.ctx.fetchImpl = before.fetchImpl;
        app.ctx.run = before.run;
        HTMLMediaElement.prototype.play = before.play;
        if (m) { s.messages.splice(s.messages.indexOf(m), 1); app.saveProject(); }
      }
    }
  },
  {
    name: 'scene beats: a reply with lightning and "the lights go out" play on the scene picture, kept per place; Off stops them (docs/LIVING.md)',
    async run(app, { go, waitFor, expect }) {
      await ensureProject(app, go);
      const p = project(app);
      const s = active(app);
      const before = { sound: app.settings.sound, reduce: app.settings.ui.reduceMotion, living: app.settings.ui.livingImages, beats: s.beats };
      // A small night lake, drawn here: sky on top, water below, the moon as a light.
      const c = document.createElement('canvas');
      c.width = 256; c.height = 170;
      const x = c.getContext('2d');
      x.fillStyle = '#132050'; x.fillRect(0, 0, 256, 72);
      x.fillStyle = '#2f6a2a'; x.fillRect(0, 72, 256, 24);
      x.fillStyle = '#1d3f78'; x.fillRect(0, 96, 256, 74);
      x.fillStyle = '#fff3d0'; x.beginPath(); x.arc(190, 26, 5, 0, 7); x.fill();
      let m = null;
      try {
        app.settings.sound = { ...normSound(before.sound), animate: 'living' };
        app.settings.ui.reduceMotion = false;
        app.settings.ui.livingImages = true;
        delete s.beats;
        const still = app.saveAsset({ mime: 'image/png', dataUrl: c.toDataURL('image/png'), width: 256, height: 170 });
        m = newMsg('narrator', '*Lightning splits the sky. —KRAKOOM— The lights go out.*', { assetId: still });
        s.messages.push(m);
        app.saveProject();
        await go('#/');
        await ensureProject(app, go);
        const living = await waitFor(function sceneLivingPictureReady() { return document.querySelector('.play-banner:not([hidden]) .living:not([data-mode="loading"])') || document.querySelector('.play-theatre-bg .living:not([data-mode="loading"])'); });
        app.emit('play:reply', { sessionId: s.id, messages: [m] });
        expect(s.beats && s.beats.state && s.beats.state.lights === 'out', `the scene state is kept on the session (${JSON.stringify(s.beats)})`);
        await waitFor(function lightsDownTo08() { return living.dataset.dark === '0.8'; });
        // The strike plays, or is skipped for a stated reason (a headless browser may report the
        // page hidden or the frame off-screen).
        await waitFor(function strikePlayedOrSkipped() { return /^(lightning|shake)$/.test(living.dataset.shot || '') || /^(lightning|shake):(hidden|offscreen|reduced)$/.test(living.dataset.shotSkipped || ''); });
        // A new mount opens in the same state (same place).
        await go('#/');
        await ensureProject(app, go);
        const again = await waitFor(function remountKeepsLightsDown() { return document.querySelector('.play-banner:not([hidden]) .living[data-dark]') || document.querySelector('.play-theatre-bg .living[data-dark]'); });
        expect(again.dataset.dark === '0.8', 'the lights stay out after a reload');
        // Off: nothing reads the replies.
        app.settings.sound = { ...app.settings.sound, animate: 'off' };
        const n = newMsg('narrator', '*The rain begins to hammer the roof.*');
        app.emit('play:reply', { sessionId: s.id, messages: [n] });
        expect(!s.beats.state.weather, 'Animate scenes Off: no beats');
      } finally {
        app.settings.sound = before.sound;
        app.settings.ui.reduceMotion = before.reduce;
        app.settings.ui.livingImages = before.living;
        if (before.beats === undefined) delete s.beats; else s.beats = before.beats;
        if (m) s.messages.splice(s.messages.indexOf(m), 1);
        app.saveProject();
      }
    }
  }
];

async function pickMenu(waitFor, label) {
  const item = await waitFor(() => [...document.querySelectorAll('.sf-menu-item')].find((b) => b.textContent.includes(label) && !b.disabled));
  item.click();
  await new Promise((r) => setTimeout(r, 0));
}
