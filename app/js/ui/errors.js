// Friendly error explanations (SPEC 7.1 "nothing dead-ends"). Pure apart from the action closures
// the caller passes in: errors are recognised by `name` and `code`, so this module imports nothing
// and runs under node. `app.explainError(err)` wraps it with the app's hooks.

/**
 * Seconds -> "about 40 s" / "about 3 min".
 * @param {number|null|undefined} s
 * @returns {string}
 */
export function formatWait(s) {
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 90) return `about ${Math.ceil(n)} s`;
  if (n < 5400) return `about ${Math.round(n / 60)} min`;
  return `about ${Math.round(n / 3600)} h`;
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url || '');
  }
}

function isLocal(provider) {
  if (!provider || !provider.baseUrl) return false;
  const host = hostOf(provider.baseUrl).replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === '::1' || host === '0.0.0.0' || /^127\./.test(host);
}

function providerName(p) {
  if (!p) return 'the provider';
  return p.name || p.id || 'the provider';
}

/**
 * Explain an error in plain words with next routes.
 * @param {unknown} err any thrown value (LLMError, SimPaused, ImageError, JsonError, StoreError, ...)
 * @param {{ retry?: Function, openSettings?: Function, openModelSwitch?: Function, useDemo?: Function,
 *   provider?: object|null, isLauncher?: boolean }} [hooks]
 *   `provider` is the chat provider involved (for local-server and AI Horde wording).
 * @returns {{ title: string, body: string, actions: { label: string, run: Function }[], code: string,
 *   tone: 'warn'|'danger'|'info', quiet: boolean }}
 *   `quiet` is true for a user stop (show nothing).
 */
export function explainError(err, hooks = {}) {
  const e = err && typeof err === 'object' ? err : { message: String(err ?? 'Unknown error') };
  const name = String(e.name || '');
  const code = String(e.code || '');
  const provider = hooks.provider || null;
  const pname = providerName(provider);
  const horde = provider && provider.kind === 'horde';
  const local = isLocal(provider);
  const msg = String(e.message || '').trim();
  const detail = e.providerMessage ? String(e.providerMessage).slice(0, 300) : '';

  const act = {
    retry: hooks.retry ? { label: 'Retry', run: hooks.retry } : null,
    settings: hooks.openSettings ? { label: 'Open settings', run: hooks.openSettings } : null,
    switchModel: hooks.openModelSwitch ? { label: 'Switch model', run: hooks.openModelSwitch } : null,
    demo: hooks.useDemo ? { label: 'Use the offline demo', run: hooks.useDemo } : null
  };
  const out = (title, body, list, tone = 'danger', extra = {}) => ({
    title, body, actions: list.filter(Boolean), code: code || name || 'unknown', tone, quiet: false, ...extra
  });

  // A stop the user asked for: nothing to explain.
  if (code === 'aborted' || name === 'AbortError') {
    return { title: 'Stopped', body: 'The request was cancelled.', actions: [], code: 'aborted', tone: 'info', quiet: true };
  }

  if (name === 'SimPaused') {
    if (code === 'call_cap') {
      return out('The living world paused at its call cap',
        'It made as many model calls as the cap allows. Raise the cap in the World view, or switch the simulation to rules mode, which costs nothing.',
        [act.retry, act.settings], 'warn');
    }
    if (code === 'rate_limit') {
      const wait = formatWait(e.retryAfter);
      return out('The living world paused: the model is rate limited',
        `${pname} asked for a break${wait ? ` (${wait})` : ''}. The last tick was rolled back, so nothing is lost. Resume later, switch model, or run in rules mode.`,
        [act.retry, act.switchModel], 'warn');
    }
  }

  if (name === 'ImageError') {
    switch (code) {
      case 'none': return out('Image generation is off', 'Pick an image provider in Settings (Pollinations is free and needs no key).', [act.settings], 'warn');
      case 'network': return out('Could not reach the image provider', 'The picture service did not answer. Check the connection or the local image server, then try again, or pick another image provider.', [act.retry, act.settings]);
      case 'auth': return out('The image provider rejected the key', 'Check the key for this image provider in Settings.', [act.settings, act.retry]);
      case 'rate_limit': {
        const wait = formatWait(e.retryAfter);
        return out('The image provider is busy', `Too many requests${wait ? `; try again in ${wait}` : ''}. AI Horde is a free community service and queues can be long; Pollinations is another free route.`, [act.retry, act.settings], 'warn');
      }
      default: return out('The picture could not be made', msg || 'The image provider returned an error. Try again or pick another provider.', [act.retry, act.settings]);
    }
  }

  if (name === 'JsonError' || code === 'json') {
    return out('The model answered in the wrong shape',
      'It was asked for structured data and returned something that could not be read, even after a correction. Try again, or switch to a stronger model for the utility role.',
      [act.retry, act.switchModel, act.demo]);
  }

  if (name === 'StoreError') {
    const body = code === 'network' || code === 'unavailable'
      ? 'The library could not be reached. If you started Story Forge with the launcher, check that its window is still open.'
      : code === 'http' && Number(e.status) === 413
        ? 'The document is too large for the library (64 MB limit). Remove some big images from the gallery.'
        : `The library refused the change (${msg || code}).`;
    return out('Saving failed', `${body} Your work is still open here; it saves again on the next change.`, [act.retry], 'danger');
  }

  if (name === 'SettingsError' || code === 'no_provider') {
    return out('No model is set up', 'Add a provider in Settings, or use the offline demo to explore.', [act.settings, act.demo], 'warn');
  }

  if (name === 'SchemaError' || name === 'ExportError' || name === 'CardError') {
    const body = code === 'too_new'
      ? 'This file was saved by a newer Story Forge. Update the app to open it.'
      : 'The file is not a Story Forge project or a character card this app can read.';
    return out('That file could not be opened', body, [], 'warn');
  }

  if (name === 'LLMError' || ['auth', 'credits', 'rate_limit', 'moderation', 'context', 'network', 'empty', 'server', 'bad_request', 'unknown'].includes(code)) {
    switch (code) {
      case 'auth':
        return out(`${pname} rejected the key`,
          `The API key is missing, wrong or revoked${detail ? ` ("${detail}")` : ''}. Paste a new key in Settings, or switch to a free route that needs none.`,
          [act.settings, act.switchModel, act.demo]);
      case 'credits':
        return out(`${pname} is out of credits`,
          'The account has no balance left for this model. Top up, or pick a free model (OpenRouter models ending in ":free", the free router, or AI Horde).',
          [act.switchModel, act.settings, act.demo], 'warn');
      case 'rate_limit': {
        const wait = formatWait(e.retryAfter);
        if (horde) {
          return out('AI Horde is busy right now',
            `AI Horde is a free community service run on volunteers' GPUs, so the queue can be long${wait ? ` (try again in ${wait})` : ''}. A free OpenRouter key is usually much faster.`,
            [act.retry, act.switchModel, act.settings], 'warn');
        }
        return out(`${pname} is rate limiting requests`,
          `Too many requests in a short time${wait ? `; try again in ${wait}` : ''}. Free models have tight limits; another model may be free right now.`,
          [act.retry, act.switchModel], 'warn');
      }
      case 'moderation':
        return out(`${pname}'s moderation blocked this`,
          'The provider filtered the request or the reply. Models marked unmoderated in the model list, AI Horde and local models do not filter.',
          [act.switchModel, act.retry]);
      case 'context':
        return out('Too much text for this model',
          'The prompt is longer than the model can read. Lower the context budget in Settings, or pick a model with a longer context.',
          [act.settings, act.switchModel]);
      case 'network':
        if (local) {
          const needsLauncher = provider.useProxy && hooks.isLauncher === false;
          return out(`The local server looks down`,
            needsLauncher
              ? `${pname} at ${provider.baseUrl} is reached through the Story Forge launcher, and this page is not running under it. Start Story Forge with StoryForge.cmd.`
              : `Nothing answered at ${provider.baseUrl}. Start ${pname}, load a model, and try again.`,
            [act.retry, act.switchModel, act.demo]);
        }
        return out(`Could not reach ${pname}`,
          'The request never got an answer. Check the internet connection (or a firewall or ad blocker), then try again.',
          [act.retry, act.switchModel, act.demo]);
      case 'empty':
        return out('The model returned nothing',
          horde
            ? 'An AI Horde worker sent back an empty reply. This happens on the free community service; trying again usually lands on another worker.'
            : 'The reply was empty (some models only "think" and run out of room). Try again, or switch model.',
          [act.retry, act.switchModel]);
      case 'server':
        return out(`${pname} had a problem`,
          `The provider's server failed${e.status ? ` (HTTP ${e.status})` : ''}. It is usually temporary: try again, or switch model.`,
          [act.retry, act.switchModel]);
      case 'bad_request':
        return out(`${pname} rejected the request`,
          `${msg || 'The request was refused.'}${detail && !msg.includes(detail) ? ` (${detail})` : ''}`,
          [act.switchModel, act.settings, act.retry]);
      default:
        return out('The request failed', `${msg ? `${msg.replace(/\.$/, '')}. ` : ''}Something went wrong talking to the model. Try again, or switch model.`, [act.retry, act.switchModel, act.demo]);
    }
  }

  return out('Something went wrong', msg || 'An unexpected error occurred.', [act.retry]);
}
