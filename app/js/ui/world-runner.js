// World view: the tick runner. One play loop at a time, ticks never overlap, every sim mutation
// (tick, skip, model world event, novelise, intervention) goes through one lock so an
// intervention can never land inside a tick that is later rolled back. The play loop runs inside a
// single long-lived app.task, so the top bar shows it with Stop. Pauses (call cap, rate limit,
// stop) become an inline notice instead of a toast.

import { signal } from './kit.js';
import { tickSim, simTime, SimPaused } from '../core/sim.js';
import { SPEEDS } from './world-model.js';

/** Resolve after `ms`, or at once when `signal` aborts (never rejects). */
function wait(ms, sig) {
  return new Promise((resolve) => {
    if (sig && sig.aborted) { resolve(); return; }
    const done = () => { clearTimeout(timer); if (sig) sig.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, Math.max(0, ms));
    if (sig) sig.addEventListener('abort', done);
  });
}

/**
 * Create the runner for the open project.
 * @param {object} app
 * @param {{ getProject: () => object|null, onTick?: (events: object[], opts: { quiet: boolean }) => void,
 *   onChange?: () => void }} hooks
 * @returns {object} runner
 */
export function createRunner(app, { getProject, onTick = () => {}, onChange = () => {} }) {
  const playing = signal(false);
  const busy = signal(false);
  /** null | { code: 'call_cap' } | { code: 'rate_limit', retryAfter: number, until: number } */
  const notice = signal(null);
  const speed = signal('normal');
  const autoResume = signal(true);
  const skipping = signal(null); // null | { done, total, label }
  let chain = Promise.resolve();
  let loopAbort = null;
  let loopDone = null;
  let stepAbort = null;
  let skipAbort = null;
  let resumeTimer = null;
  let destroyed = false;

  /** Run `fn` with the sim to itself (after any tick or mutation in flight). */
  const lock = (fn) => {
    const run = chain.then(() => fn());
    chain = run.then(() => {}, () => {});
    return run;
  };

  const intervalMs = () => (SPEEDS.find((s) => s.id === speed.peek()) || SPEEDS[1]).ms;

  const clearResume = () => {
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = null;
  };

  /** One tick under the lock. Resolves { ok, events } or { ok: false, err }. Never rejects. */
  const tickOnce = (sig, { rules = false, quiet = false } = {}) => lock(async () => {
    const project = getProject();
    if (!project || !project.sim) return { ok: false, err: null };
    if (sig && sig.aborted) return { ok: false, err: new SimPaused('aborted', 'Stopped') };
    busy.set(true);
    try {
      const useRules = rules || project.sim.settings.mode === 'rules';
      const events = await tickSim(useRules ? null : app.ctx, project, { signal: sig });
      // "Model calls saved": every tick that ran on rules instead of the director.
      if (useRules) project.sim.stats.rulesTicks = (Number(project.sim.stats.rulesTicks) || 0) + 1;
      if (notice.peek() && notice.peek().code !== 'rate_limit') notice.set(null);
      app.saveProject();
      onTick(events, { quiet });
      return { ok: true, events };
    } catch (err) {
      return { ok: false, err };
    } finally {
      busy.set(false);
    }
  });

  /** Turn a failed tick into the right pause. */
  const handleError = (err) => {
    if (!err) return;
    if (err instanceof SimPaused || (err && err.name === 'SimPaused')) {
      if (err.code === 'aborted') return;
      if (err.code === 'call_cap') { notice.set({ code: 'call_cap' }); onChange(); return; }
      if (err.code === 'rate_limit') {
        const wait = Number.isFinite(err.retryAfter) && err.retryAfter > 0 ? Math.ceil(err.retryAfter) : 30;
        notice.set({ code: 'rate_limit', retryAfter: wait, until: Date.now() + wait * 1000 });
        clearResume();
        if (autoResume.peek()) {
          resumeTimer = setTimeout(() => {
            resumeTimer = null;
            if (destroyed || !notice.peek() || notice.peek().code !== 'rate_limit') return;
            notice.set(null);
            api.play();
          }, wait * 1000);
        }
        onChange();
        return;
      }
    }
    app.showError(err);
  };

  const api = {
    playing, busy, notice, speed, autoResume, skipping, lock,

    /** Start the play loop (first tick at once, then one tick per speed interval). */
    play() {
      if (destroyed || playing.peek()) return;
      const project = getProject();
      if (!project || !project.sim) return;
      clearResume();
      if (notice.peek() && notice.peek().code === 'rate_limit') notice.set(null);
      const own = new AbortController();
      loopAbort = own;
      playing.set(true);
      loopDone = app.task('The world is living', async (sig, task) => {
        const relay = () => own.abort();
        sig.addEventListener('abort', relay);
        try {
          while (!own.signal.aborted) {
            const r = await tickOnce(own.signal);
            if (!r.ok) {
              handleError(r.err);
              break;
            }
            const p = getProject();
            if (p && p.sim) task.setStatus(simTime(p.sim).label);
            await wait(intervalMs(), own.signal);
          }
        } finally {
          sig.removeEventListener('abort', relay);
        }
      }, { silent: true, retry: false }).catch(() => {}).finally(() => {
        if (loopAbort === own) loopAbort = null;
        playing.set(false);
        onChange();
      });
      onChange();
    },

    /** Stop the loop (aborting a tick in flight, which the engine rolls back). Resolves when it ended. */
    pause() {
      clearResume();
      if (loopAbort) loopAbort.abort();
      if (stepAbort) stepAbort.abort();
      return loopDone ? loopDone.then(() => {}, () => {}) : Promise.resolve();
    },

    toggle() {
      if (playing.peek()) return api.pause();
      api.play();
      return Promise.resolve();
    },

    /** One tick. Rules mode runs without a task; model mode runs as an app.task with Stop. */
    async step() {
      if (destroyed || busy.peek() || skipping.peek()) return;
      if (playing.peek()) await api.pause();
      const project = getProject();
      if (!project || !project.sim) return;
      clearResume();
      if (project.sim.settings.mode === 'rules') {
        const ac = new AbortController();
        stepAbort = ac;
        const r = await tickOnce(ac.signal);
        if (stepAbort === ac) stepAbort = null;
        if (!r.ok) handleError(r.err);
        return;
      }
      const r = await app.task('One tick of the world', (sig) => tickOnce(sig), { silent: true, retry: false }).catch(() => null);
      if (r && !r.ok) handleError(r.err);
    },

    /**
     * Run `n` rules-mode ticks as fast as possible, with progress and Stop.
     * @param {number} n
     * @param {string} label
     */
    async skip(n, label = 'Skipping ahead') {
      if (destroyed || skipping.peek()) return;
      await api.pause();
      const total = Math.max(1, Math.floor(n));
      skipping.set({ done: 0, total, label });
      const ac = new AbortController();
      skipAbort = ac;
      try {
        await app.task(label, async (sig, task) => {
          const relay = () => ac.abort();
          sig.addEventListener('abort', relay);
          try {
            for (let i = 0; i < total && !ac.signal.aborted; i++) {
              const quiet = i < total - 1 && i % 4 !== 3;
              const r = await tickOnce(ac.signal, { rules: true, quiet });
              if (!r.ok) { handleError(r.err); break; }
              if (!quiet) {
                skipping.set({ done: i + 1, total, label });
                task.setStatus(`${i + 1} of ${total} ticks`);
                await wait(0);
              }
            }
          } finally {
            sig.removeEventListener('abort', relay);
          }
        }, { silent: true, retry: false }).catch(() => {});
      } finally {
        if (skipAbort === ac) skipAbort = null;
        skipping.set(null);
        onTick([], { quiet: false });
        onChange();
      }
    },

    /** Stop a running skip. */
    stopSkip() {
      if (skipAbort) skipAbort.abort();
    },

    /**
     * Run `fn(signal)` as one world change after pausing the loop: under the lock, as an app.task
     * with Stop, then save and redraw. Used by the player turn, god tools and time skips. Resolves
     * fn's value, or null when it failed (the error is shown or turned into a pause notice).
     * @param {string} label task label
     * @param {(signal: AbortSignal) => Promise<any>|any} fn
     */
    async act(label, fn) {
      if (destroyed || skipping.peek()) return null;
      if (playing.peek()) await api.pause();
      clearResume();
      busy.set(true);
      let failure = null;
      const value = await app.task(label, (sig) => lock(() => fn(sig)), { silent: true, retry: false })
        .catch((err) => { failure = err; return null; });
      busy.set(false);
      if (failure) handleError(failure);
      if (notice.peek() && notice.peek().code !== 'rate_limit' && !failure) notice.set(null);
      app.saveProject();
      onTick([], { quiet: false });
      onChange();
      return failure ? null : value;
    },

    /** Clear the notice (after raising the cap or switching mode). */
    clearNotice() {
      clearResume();
      notice.set(null);
      onChange();
    },

    /** Turn auto-resume on or off while a rate-limit notice shows. */
    setAutoResume(on) {
      autoResume.set(!!on);
      const n = notice.peek();
      if (!n || n.code !== 'rate_limit') return;
      clearResume();
      if (on) {
        const left = Math.max(0, n.until - Date.now());
        resumeTimer = setTimeout(() => {
          resumeTimer = null;
          if (destroyed || !notice.peek() || notice.peek().code !== 'rate_limit') return;
          notice.set(null);
          api.play();
        }, left);
      }
    },

    /** Show a pause the way a tick would (also used by the demo screenshot states). */
    showPause: handleError,

    /** Pause everything and wait for the loop and any locked work to settle. */
    async destroy() {
      destroyed = true;
      clearResume();
      if (skipAbort) skipAbort.abort();
      await api.pause();
      await chain.catch(() => {});
    }
  };
  return api;
}
