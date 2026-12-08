// Play view: the second opinion on replies (0.5.0, core/critic.js). After a turn, when the chat is
// idle, the newest replies are reviewed one at a time in the background (never blocking the chat,
// never changing a reply). The review lands on the reply's version; a badge in the message head
// shows it, its sheet lists the findings with their quotes, and "Fix with notes" writes the reply
// again through the writer as a new version. In "Fix automatically" a serious finding on the last
// reply does that once by itself.
//
// The Backroom forge's preset (its system preamble and logit-bias words) comes from the launcher's
// /api/forges, read at most once a minute; when it says the forge's text server is down, the model
// check is skipped at once (a closed local port costs about 2 s per try on Windows) and the sheet
// offers to start it.

import { h, Button, Modal, toast } from './kit.js';
import {
  criticSettings, criticRoute, reviewable, reviewOf, reviewKey, reviewReply, attachReview, shouldAutoFix, highFindings
} from '../core/critic.js';

const FORGE_TTL = 60 * 1000;

/**
 * The review runner and badge for one message list.
 * @param {object} app
 * @param {{ project: () => object, session: () => object|null, busy: object }} ctl
 * @param {{ onChange: (msg: object) => void, fix: (msg: object, review: object, auto: boolean) => void, canFix: (msg: object) => boolean }} hooks
 */
export function createCriticRunner(app, ctl, { onChange, fix, canFix }) {
  const tried = new Set();    // review keys asked for in this view (a failed one is not retried by itself)
  const running = new Set();  // review keys in flight
  const controllers = new Set();
  let chain = Promise.resolve();
  let disposed = false;
  let forgeCache = { at: 0, value: null };

  /** The Backroom report from the launcher, cached; null without the launcher or for another critic. */
  async function forgeReport(force = false) {
    const route = criticRoute(app.settings);
    if (!route || (route.provider.templateId || route.provider.id) !== 'backroom') return null;
    if (!force && forgeCache.value && Date.now() - forgeCache.at < FORGE_TTL) return forgeCache.value;
    try {
      const res = await app.ctx.fetchImpl('api/forges', { headers: { Accept: 'application/json' } });
      const j = res.ok ? await res.json() : null;
      forgeCache = { at: Date.now(), value: j && j.backroom ? j.backroom : null };
    } catch {
      forgeCache = { at: Date.now(), value: null };
    }
    return forgeCache.value;
  }

  /** Review the newest replies (everything after the player's last line) that have none yet. */
  function consider() {
    if (disposed || criticSettings(app.settings).mode === 'off') return;
    const s = ctl.session();
    if (!s || ctl.busy.peek()) return;
    const msgs = s.messages || [];
    const due = [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.role === 'player') break;
      if (!reviewable(m) || reviewOf(m)) continue;
      const key = reviewKey(m);
      if (!tried.has(key)) due.unshift({ m, key });
    }
    for (const { m, key } of due) {
      tried.add(key);
      running.add(key);
      chain = chain.then(() => run(s, m, key)).catch(() => {}).finally(() => running.delete(key));
    }
  }

  async function run(s, m, key) {
    if (disposed || !s.messages.includes(m) || reviewKey(m) !== key) return;
    onChange(null); // show "checking"
    const { timeoutMs } = criticSettings(app.settings);
    const ctrl = new AbortController();
    controllers.add(ctrl);
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let review;
    try {
      const forge = await forgeReport();
      const t = forge && forge.text;
      const offline = t && t.up === false ? (t.loading ? 'The Backroom forge is still loading its model' : 'The Backroom forge is not running') : '';
      review = await reviewReply(app.ctx, ctl.project(), s, m, { forge: forge && forge.preset, signal: ctrl.signal, offline });
    } finally {
      clearTimeout(timer);
      controllers.delete(ctrl);
    }
    if (disposed) return;
    if (review.status === 'cancelled') {
      if (!ctrl.signal.aborted) return;
      review.status = 'error';
      review.error = `no answer within ${Math.round(timeoutMs / 1000)} s`;
    }
    if (review.status === 'error' && review.findings.length) review.status = 'issues';
    if (!attachReview(m, review)) return; // the reply moved on while it was read
    onChange(m);
    if (shouldAutoFix(app.settings, s, m, review) && canFix(m) && !ctl.busy.peek() && ctl.session() === s) {
      m.criticFixed = true;
      fix(m, review, true);
    }
  }

  /** Read this reply again now (after starting the forge, or on request). */
  function again(m) {
    const key = reviewKey(m);
    tried.delete(key);
    const v = m.versions[m.active];
    if (v && v.review) delete v.review;
    forgeCache = { at: 0, value: null };
    consider();
  }

  async function startForge(m, button) {
    if (button) button.disabled = true;
    toast('Starting the Backroom forge (a cold start can take a few minutes)...', { ms: 4000 });
    try {
      const res = await app.ctx.fetchImpl('api/forges/backroom/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ target: 'text' })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || j.ok === false) throw new Error((j && j.error && j.error.message) || j.message || `the launcher answered ${res.status}`);
      toast('The Backroom forge is up.', { tone: 'ok', ms: 2400 });
      again(m);
    } catch (err) {
      toast(`The Backroom forge did not start: ${err && err.message ? err.message : err}`, { tone: 'error', ms: 6000 });
    } finally {
      if (button) button.disabled = false;
    }
  }

  function sheet(m, review) {
    const high = highFindings(review).length;
    const items = review.findings.map((f) => h('li', { class: ['crit-item', `crit-item--${f.severity}`] },
      h('div.crit-item-head', null, h('strong', null, f.label), h('span.crit-src.faint', null, f.source === 'model' ? 'second opinion' : 'quick check')),
      f.quote ? h('blockquote.crit-quote', null, f.quote) : null,
      f.note ? h('p.crit-note.dim', null, f.note) : null));
    const status = review.offline
      ? h('p.crit-status', null, `${review.offline}: only the quick checks ran.`)
      : review.status === 'error'
        ? h('p.crit-status', null, `The second opinion did not answer (${review.error}); only the quick checks ran.`)
        : review.checked.includes('model')
          ? h('p.crit-status.dim', null, `Read by ${review.model || 'the second-opinion model'} and the quick checks.`)
          : h('p.crit-status.dim', null, 'Quick checks only. Set a second-opinion model in Settings > Models to have the reply read against the sheet and the chat.');
    const offerStart = review.offline && /not running/.test(review.offline); // never a second start while it loads
    Modal({
      title: review.findings.length ? `Second opinion: ${review.findings.length} note${review.findings.length === 1 ? '' : 's'}` : 'Second opinion: no problems',
      icon: 'check', class: 'crit-modal',
      body: [status, review.findings.length ? h('ul.crit-list', null, ...items) : null],
      actions: [
        offerStart ? { label: 'Start the Backroom forge', variant: 'ghost', onClick: () => { startForge(m, null); } } : null,
        { label: 'Read again', variant: 'quiet', onClick: () => again(m) },
        review.findings.length && canFix(m)
          ? { label: high ? 'Fix with notes' : 'Fix the small things', variant: 'primary', onClick: () => fix(m, review, false) }
          : { label: 'Close', variant: 'primary' }
      ].filter(Boolean)
    });
  }

  /** The badge for a message head: checking, a count of notes, a quiet check, or nothing. */
  function badge(m) {
    if (criticSettings(app.settings).mode === 'off' || !reviewable(m)) return null;
    const review = reviewOf(m);
    if (!review) {
      return running.has(reviewKey(m)) ? h('span.crit-badge.crit-badge--checking', { title: 'The second opinion is reading this reply' }, 'checking') : null;
    }
    const n = review.findings.length;
    const high = highFindings(review).length;
    const tone = high ? 'high' : n ? 'low' : review.status === 'error' || review.offline ? 'off' : 'ok';
    const label = n ? `${n} note${n === 1 ? '' : 's'}` : tone === 'off' ? 'not read' : 'ok';
    const title = n ? review.findings.map((f) => f.label).join(', ') : tone === 'off' ? (review.offline || `The second opinion did not answer: ${review.error}`) : 'Second opinion: no problems';
    return h('button', { type: 'button', class: ['crit-badge', `crit-badge--${tone}`], title, onClick: () => sheet(m, review) }, label);
  }

  function dispose() {
    disposed = true;
    for (const c of controllers) c.abort();
    controllers.clear();
  }

  return { consider, badge, again, dispose, checking: (m) => running.has(reviewKey(m)) };
}
