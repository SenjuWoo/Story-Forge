// Hash router (SPEC 7.4). parseRoute/formatRoute are pure (tested under node); startRouter wires
// `hashchange` and is only called by the shell. Importing this module does nothing.

/** Top-level views (no project needed). */
export const TOP_VIEWS = Object.freeze(['home', 'chats', 'forge', 'settings', 'presets']);

/** Views that live under a project: `#/p/<id>/<view>`. */
export const PROJECT_VIEWS = Object.freeze(['write', 'bible', 'play', 'vn', 'manga', 'world', 'codex', 'gallery']);

/** Every view module name (`app/js/ui/views/<name>.js`). */
export const VIEW_NAMES = Object.freeze([...TOP_VIEWS, ...PROJECT_VIEWS]);

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Parse a location hash into a route.
 * `#/home`, `#/chats`, `#/forge`, `#/settings`, `#/presets`, `#/p/<id>/<view>[/rest...][?k=v]`.
 * Unknown routes resolve to home; `#/p/<id>` resolves to that project's `write`.
 * @param {string} hash e.g. location.hash ('#/p/prj_x/write/ch1?focus=1')
 * @returns {{ name: string, projectId: string|null, params: { rest: string[], query: Record<string,string> } }}
 */
export function parseRoute(hash) {
  let s = String(hash || '').replace(/^#/, '');
  let query = {};
  const qi = s.indexOf('?');
  if (qi >= 0) {
    const qs = s.slice(qi + 1);
    s = s.slice(0, qi);
    for (const part of qs.split('&')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      const k = decode((eq >= 0 ? part.slice(0, eq) : part).replace(/\+/g, ' '));
      const v = eq >= 0 ? decode(part.slice(eq + 1).replace(/\+/g, ' ')) : '';
      if (k) query[k] = v;
    }
  }
  const segs = s.split('/').filter(Boolean).map(decode);
  const home = { name: 'home', projectId: null, params: { rest: [], query } };
  if (!segs.length) return home;
  if (segs[0] === 'p') {
    const id = segs[1];
    if (!id || !ID_RE.test(id)) return home;
    const view = segs[2] || 'write';
    if (!PROJECT_VIEWS.includes(view)) return { name: 'write', projectId: id, params: { rest: [], query } };
    return { name: view, projectId: id, params: { rest: segs.slice(3), query } };
  }
  if (TOP_VIEWS.includes(segs[0])) return { name: segs[0], projectId: null, params: { rest: segs.slice(1), query } };
  return home;
}

/**
 * Build a hash for a route. Accepts a route object or (name, projectId, params).
 * @param {string|{ name: string, projectId?: string|null, params?: { rest?: string[], query?: object } }} nameOrRoute
 * @param {string|null} [projectId]
 * @param {{ rest?: string[], query?: Record<string, string|number|boolean> }} [params]
 * @returns {string} e.g. '#/p/prj_x/write'
 */
export function formatRoute(nameOrRoute, projectId = null, params = {}) {
  const r = typeof nameOrRoute === 'object' && nameOrRoute
    ? nameOrRoute
    : { name: nameOrRoute, projectId, params };
  const name = r.name || 'home';
  const p = r.params || {};
  const rest = (p.rest || []).map((x) => encodeURIComponent(String(x)));
  let path;
  if (PROJECT_VIEWS.includes(name) && r.projectId) path = ['p', encodeURIComponent(r.projectId), name, ...rest];
  else if (TOP_VIEWS.includes(name)) path = [name, ...rest];
  else path = ['home'];
  const q = Object.entries(p.query || {}).filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
  return `#/${path.join('/')}${q ? `?${q}` : ''}`;
}

/**
 * Normalise anything `app.navigate` accepts into a hash: a hash string ('#/forge'), a bare path
 * ('/forge', 'forge'), a view name ('write' -> needs projectId) or a route object.
 * @param {string|object} target
 * @param {string|null} [currentProjectId] used for bare project view names
 * @returns {string}
 */
export function toHash(target, currentProjectId = null) {
  if (target && typeof target === 'object') return formatRoute(target);
  const s = String(target || '').trim();
  if (!s) return '#/home';
  if (s.startsWith('#')) return formatRoute(parseRoute(s));
  if (PROJECT_VIEWS.includes(s)) return currentProjectId ? formatRoute(s, currentProjectId) : '#/home';
  return formatRoute(parseRoute(`#/${s.replace(/^\/+/, '')}`));
}

/** True when two routes point at the same view and parameters. */
export function sameRoute(a, b) {
  return !!a && !!b && formatRoute(a) === formatRoute(b);
}

/**
 * Listen for hash changes. Calls `onChange(route)` now and on every change. Returns a disposer.
 * @param {(route: object) => void} onChange
 * @param {Window} [win]
 */
export function startRouter(onChange, win = globalThis.window) {
  const fire = () => onChange(parseRoute(win.location.hash));
  win.addEventListener('hashchange', fire);
  fire();
  return () => win.removeEventListener('hashchange', fire);
}
