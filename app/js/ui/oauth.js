// OpenRouter sign-in with PKCE S256 (https://openrouter.ai/docs/use-cases/oauth-pkce).
// startOpenRouterLogin() leaves the page; on return main.js calls finishOpenRouterLogin(), which
// exchanges the ?code= for a user key and stores it with setKey('openrouter', key). The key and the
// code are never logged, toasted or stored anywhere but localStorage. Importing does nothing.

import { setKey } from '../core/settings.js';

const VERIFIER_KEY = 'storyforge.pkce.verifier';
export const OPENROUTER_AUTH_URL = 'https://openrouter.ai/auth';
export const OPENROUTER_KEYS_URL = 'https://openrouter.ai/api/v1/auth/keys';

/**
 * Base64url without padding.
 * @param {Uint8Array|ArrayBuffer} bytes
 * @returns {string}
 */
export function base64Url(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * A random PKCE code verifier (43 chars of base64url from 32 random bytes).
 * @param {Crypto} [cryptoImpl]
 * @returns {string}
 */
export function randomVerifier(cryptoImpl = globalThis.crypto) {
  const bytes = new Uint8Array(32);
  cryptoImpl.getRandomValues(bytes);
  return base64Url(bytes);
}

/**
 * S256 code challenge: base64url(sha256(ascii(verifier))). Pure.
 * @param {string} verifier
 * @param {Crypto} [cryptoImpl]
 * @returns {Promise<string>}
 */
export async function pkceChallenge(verifier, cryptoImpl = globalThis.crypto) {
  const data = new TextEncoder().encode(String(verifier));
  const digest = await cryptoImpl.subtle.digest('SHA-256', data);
  return base64Url(new Uint8Array(digest));
}

/**
 * The OpenRouter authorisation URL.
 * @param {string} callbackUrl where OpenRouter sends the user back (origin + pathname)
 * @param {string} challenge from pkceChallenge
 * @returns {string}
 */
export function buildAuthUrl(callbackUrl, challenge) {
  const q = new URLSearchParams({ callback_url: callbackUrl, code_challenge: challenge, code_challenge_method: 'S256' });
  return `${OPENROUTER_AUTH_URL}?${q.toString()}`;
}

/**
 * Remove `code` (and `state`) from a URL, keeping the hash and other query parameters.
 * @param {string} href
 * @returns {string}
 */
export function stripAuthParams(href) {
  const u = new URL(href);
  u.searchParams.delete('code');
  u.searchParams.delete('state');
  const qs = u.searchParams.toString();
  return `${u.pathname}${qs ? `?${qs}` : ''}${u.hash}`;
}

/**
 * Begin the sign-in: store a verifier in sessionStorage and navigate to OpenRouter.
 * @param {{ location?: Location, storage?: Storage, navigate?: (url: string) => void }} [deps]
 */
export async function startOpenRouterLogin({ location = globalThis.location, storage = globalThis.sessionStorage, navigate } = {}) {
  const verifier = randomVerifier();
  storage.setItem(VERIFIER_KEY, verifier);
  const challenge = await pkceChallenge(verifier);
  const url = buildAuthUrl(`${location.origin}${location.pathname}`, challenge);
  if (navigate) navigate(url);
  else location.assign(url);
}

/**
 * Finish the sign-in when the page URL carries `?code=`. Exchanges the code for a key, stores it,
 * cleans the URL. Never throws; returns what happened.
 * @param {{ location?: Location, storage?: Storage, keyStorage?: Storage, fetchImpl?: Function,
 *   history?: History }} [deps]
 * @returns {Promise<{ status: 'none'|'ok'|'error', message?: string }>}
 */
export async function finishOpenRouterLogin({
  location = globalThis.location, storage = globalThis.sessionStorage, keyStorage, fetchImpl, history = globalThis.history
} = {}) {
  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  if (!code) return { status: 'none' };
  const clean = () => { try { history.replaceState(history.state, '', stripAuthParams(location.href)); } catch { /* ignore */ } };
  const verifier = storage && storage.getItem(VERIFIER_KEY);
  if (!verifier) {
    clean();
    return { status: 'error', message: 'The sign-in could not be finished in this tab (the browser forgot the sign-in request). Try again.' };
  }
  const f = fetchImpl || ((...a) => globalThis.fetch(...a));
  try {
    const res = await f(OPENROUTER_KEYS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' })
    });
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    if (!res.ok || !body || typeof body.key !== 'string' || !body.key) {
      const why = body && body.error && (body.error.message || body.error) ? String(body.error.message || body.error).slice(0, 160) : `HTTP ${res.status}`;
      return { status: 'error', message: `OpenRouter did not issue a key (${why}).` };
    }
    setKey('openrouter', body.key, keyStorage);
    return { status: 'ok' };
  } catch {
    return { status: 'error', message: 'Could not reach OpenRouter to finish the sign-in. Check the connection and try again.' };
  } finally {
    try { storage.removeItem(VERIFIER_KEY); } catch { /* ignore */ }
    clean();
  }
}
