// One job at a time on the local GPU (docs/AUDIO.md "One GPU job at a time"). Pictures on a local
// server, picture-to-video, music and sound effects all wait their turn here, so two heavy models
// never load side by side. One queue per app context (tests get a fresh one per context). DOM-free.
//
// - `run(fn, { signal, priority, label })`: fn(signal) runs once every job ahead of it finished.
//   A stop while waiting leaves the queue at once (the slot is never taken); a stop while running
//   is fn's own business (it gets the signal).
// - priority: higher runs first among the waiting jobs ('animate' clips use -1, everything else 0);
//   equal priorities keep their order.
// - A job must not wait for another queued job from inside its own run (that would wait forever).

const QUEUES = new WeakMap();

function abortError(signal) {
  const reason = signal && signal.reason;
  if (reason instanceof Error && reason.name === 'AbortError') return reason;
  const err = new Error('Stopped');
  err.name = 'AbortError';
  err.code = 'aborted';
  return err;
}

/**
 * A new serial queue.
 * @returns {{ run<T>(fn: (signal?: AbortSignal) => Promise<T>|T, opts?: { signal?: AbortSignal, priority?: number, label?: string }): Promise<T>,
 *   readonly busy: boolean, readonly waiting: number, readonly current: string, snapshot(): { running: string, waiting: string[] } }}
 */
export function createGpuQueue() {
  const waiting = []; // { fn, signal, priority, label, resolve, reject, seq, onAbort }
  let running = null;
  let seq = 0;

  const pump = () => {
    if (running || !waiting.length) return;
    let best = 0;
    for (let i = 1; i < waiting.length; i++) {
      const a = waiting[i];
      const b = waiting[best];
      if (a.priority > b.priority || (a.priority === b.priority && a.seq < b.seq)) best = i;
    }
    const job = waiting.splice(best, 1)[0];
    if (job.signal && job.onAbort) job.signal.removeEventListener('abort', job.onAbort);
    running = job;
    Promise.resolve()
      .then(() => job.fn(job.signal))
      .then(job.resolve, job.reject)
      .finally(() => {
        running = null;
        pump();
      });
  };

  return {
    run(fn, { signal, priority = 0, label = '' } = {}) {
      if (typeof fn !== 'function') return Promise.reject(new TypeError('gpu queue: run(fn) needs a function'));
      if (signal && signal.aborted) return Promise.reject(abortError(signal));
      return new Promise((resolve, reject) => {
        const job = { fn, signal, priority: Number(priority) || 0, label: String(label || ''), resolve, reject, seq: ++seq, onAbort: null };
        if (signal) {
          job.onAbort = () => {
            const i = waiting.indexOf(job);
            if (i >= 0) {
              waiting.splice(i, 1);
              reject(abortError(signal));
            }
          };
          signal.addEventListener('abort', job.onAbort, { once: true });
        }
        waiting.push(job);
        pump();
      });
    },
    get busy() { return !!running; },
    get waiting() { return waiting.length; },
    get current() { return running ? running.label : ''; },
    snapshot() { return { running: running ? running.label : '', waiting: waiting.map((j) => j.label) }; }
  };
}

/**
 * The queue of one app context (created on first use). Without a context every call gets its own
 * queue, so nothing is serialised.
 * @param {object|null} ctx
 */
export function gpuQueue(ctx) {
  if (!ctx || typeof ctx !== 'object') return createGpuQueue();
  let q = QUEUES.get(ctx);
  if (!q) {
    q = createGpuQueue();
    QUEUES.set(ctx, q);
  }
  return q;
}
