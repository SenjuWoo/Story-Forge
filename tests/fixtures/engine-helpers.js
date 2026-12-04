// Shared helpers for the engine suites (settings, prompt, context, forge, write, play, demo).
// Not a test file: node --test only runs *.test.js.

import { createContext } from '../../app/js/core/context.js';
import { newAppSettings } from '../../app/js/core/schema.js';

/** Map-backed localStorage stand-in. */
export function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    get size() {
      return m.size;
    },
    dump: () => Object.fromEntries(m)
  };
}

/**
 * A scripted mock provider. `script` is a function (request, index) -> string | Promise<string>
 * (throw to fail a call), or an array of replies used in order. Every request is recorded.
 */
export function scriptedProvider(script, extra = {}) {
  const requests = [];
  const handler = async (request) => {
    const i = requests.length;
    requests.push(request);
    if (typeof script === 'function') return script(request, i);
    if (i >= script.length) throw new Error(`script exhausted at call ${i + 1} (${request.meta && request.meta.task})`);
    const r = script[i];
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r(request, i) : r;
  };
  return { provider: { id: 'mock', kind: 'mock', name: 'Scripted', baseUrl: '', useProxy: false, streaming: true, headers: {}, handler, ...extra }, requests };
}

/** Settings whose writer (and every other role) is the given provider. */
export function settingsFor(provider, partial = {}) {
  return newAppSettings({ providers: [provider], roles: { writer: { providerId: provider.id, model: '' } }, ...partial });
}

/** A context over a scripted mock: { ctx, requests, provider }. */
export function scriptedContext(script, { settings: partial = {}, providerExtra = {}, ...ctxOpts } = {}) {
  const { provider, requests } = scriptedProvider(script, providerExtra);
  const ctx = createContext({ settings: settingsFor(provider, partial), ...ctxOpts });
  return { ctx, requests, provider };
}

/** Reply per task id: map of taskId -> reply (string | object -> JSON | function | Error). */
export function byTask(map, fallback = 'Fallback text.') {
  return (request, i) => {
    const task = request.meta && request.meta.task;
    let r = Object.prototype.hasOwnProperty.call(map, task) ? map[task] : fallback;
    if (typeof r === 'function') r = r(request, i);
    if (r instanceof Error) throw r;
    return typeof r === 'string' ? r : JSON.stringify(r);
  };
}

/** Text of the last message of a request. */
export const lastMessage = (req) => req.messages[req.messages.length - 1];
/** System message text of a request ('' when none). */
export const systemText = (req) => (req.messages[0] && req.messages[0].role === 'system' ? req.messages[0].content : '');
