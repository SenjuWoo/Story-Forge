// LLMError and HTTP error classification. Re-exported by llm.js (import from there).

const CODE_MESSAGES = {
  auth: 'The provider rejected the API key',
  credits: 'The account is out of credits',
  rate_limit: 'Rate limited by the provider',
  moderation: 'The provider\'s moderation blocked the request',
  context: 'The prompt is longer than the model\'s context',
  network: 'Could not reach the provider',
  aborted: 'Cancelled',
  empty: 'The model returned no text',
  server: 'The provider had a server error',
  bad_request: 'The provider rejected the request',
  unknown: 'The request failed'
};

/**
 * Error from a model call. `code` is one of: auth | credits | rate_limit | moderation | context |
 * network | aborted | empty | server | bad_request | unknown.
 * Fields: status (HTTP status or 0), retryAfter (seconds or null), providerMessage (string),
 * partial (text received before a mid-stream error, '' otherwise).
 */
export class LLMError extends Error {
  /**
   * @param {string} code
   * @param {string} [message]
   * @param {{ status?: number, retryAfter?: number|null, providerMessage?: string,
   *   partial?: string, cause?: unknown }} [info]
   */
  constructor(code, message, info = {}) {
    const providerMessage = info.providerMessage || '';
    const base = message || CODE_MESSAGES[code] || CODE_MESSAGES.unknown;
    super(providerMessage && !message ? `${base}: ${providerMessage}` : base);
    this.name = 'LLMError';
    this.code = CODE_MESSAGES[code] ? code : 'unknown';
    this.status = info.status || 0;
    this.retryAfter = info.retryAfter === undefined ? null : info.retryAfter;
    this.providerMessage = providerMessage;
    this.partial = info.partial || '';
    if (info.cause !== undefined) this.cause = info.cause;
  }
}

/** Read a header from a Headers instance or a plain object (case-insensitive). */
function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  const lower = name.toLowerCase();
  for (const k of Object.keys(headers)) if (k.toLowerCase() === lower) return headers[k];
  return null;
}

/**
 * Retry-After header value -> seconds (number) or null. Accepts delta-seconds or an HTTP date.
 * @param {string|null} value
 * @param {number} [now=Date.now()]
 * @returns {number|null}
 */
export function parseRetryAfter(value, now = Date.now()) {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.ceil(Number(s));
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.ceil((t - now) / 1000));
}

/**
 * Pull a human message out of a provider error body (JSON or text). OpenRouter nests the upstream
 * message in error.metadata.raw; that is appended when it adds information.
 * @param {string} bodyText
 * @returns {string}
 */
export function providerMessageFrom(bodyText) {
  if (bodyText === null || bodyText === undefined) return '';
  const raw = String(bodyText).trim();
  if (!raw) return '';
  try {
    const j = JSON.parse(raw);
    return messageFromObject(j) || raw.slice(0, 500);
  } catch {
    // HTML error pages: keep it short and readable.
    return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
  }
}

/** Message from an already-parsed error object ({error:{message}} | {error:'..'} | {message} | {detail}). */
export function messageFromObject(j) {
  if (!j || typeof j !== 'object') return typeof j === 'string' ? j : '';
  const e = j.error !== undefined ? j.error : j;
  if (typeof e === 'string') return e;
  if (!e || typeof e !== 'object') return '';
  let msg = e.message || e.msg || (typeof e.detail === 'string' ? e.detail : '') || j.message || '';
  if (!msg && Array.isArray(j.detail)) msg = j.detail.map((d) => d && (d.msg || d.message)).filter(Boolean).join('; ');
  const meta = e.metadata;
  if (meta && typeof meta.raw === 'string' && meta.raw && !String(msg).includes(meta.raw)) {
    msg = msg ? `${msg} (${meta.raw.slice(0, 300)})` : meta.raw.slice(0, 300);
  }
  if (meta && Array.isArray(meta.reasons) && meta.reasons.length) msg += ` [${meta.reasons.join(', ')}]`;
  return String(msg || '');
}

const CONTEXT_RE = /context[ _-]?(length|window|size|limit)|maximum context|too many tokens|token limit|prompt is too long|input is too long|exceeds? the (maximum|max|model)|reduce the length|maximum.{0,30}tokens|tokens? exceed|too long for/i;
const MODERATION_RE = /moderat|flagged|content (policy|filter)|safety (system|filter)/i;

/**
 * Map an HTTP failure to an LLMError.
 * 401/403 -> auth (403 with a moderation body -> moderation); 402 -> credits; 429 -> rate_limit
 * with retryAfter; 400/413/422 mentioning context or token length -> context, other 4xx ->
 * bad_request; 408 -> network; 5xx -> server; anything else -> unknown.
 * @param {number} status
 * @param {string} bodyText
 * @param {Headers|Record<string,string>} [headers]
 * @returns {LLMError}
 */
export function classifyHttpError(status, bodyText, headers) {
  const providerMessage = providerMessageFrom(bodyText);
  const text = `${providerMessage} ${bodyText || ''}`;
  const info = { status: status || 0, providerMessage, retryAfter: parseRetryAfter(headerValue(headers, 'retry-after')) };
  let code = 'unknown';
  if (status === 401) code = 'auth';
  else if (status === 403) code = MODERATION_RE.test(text) ? 'moderation' : 'auth';
  else if (status === 402) code = 'credits';
  else if (status === 429) code = 'rate_limit';
  else if (status === 408) code = 'network';
  else if (status === 400 || status === 413 || status === 422) code = CONTEXT_RE.test(text) ? 'context' : 'bad_request';
  else if (status >= 500 && status < 600) code = 'server';
  else if (status >= 400 && status < 500) code = 'bad_request';
  return new LLMError(code, undefined, info);
}
