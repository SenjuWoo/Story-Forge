// Settings view: tabs Models, Story defaults, Chat, Interface, Data. Every change is written at once
// through app.saveSettings() (which emits settings:changed). Tab from ?tab=models|defaults|chat|interface|data.

import { h, mount as mountNodes, clear, signal, effect, Tabs } from '../kit.js';
import { modelsPanel } from '../settings-models.js';
import { defaultsPanel, interfacePanel } from '../settings-ui.js';
import { dataPanel } from '../settings-data.js';
import { chatPanel } from '../settings-chat.js';

const TABS = [
  { id: 'models', label: 'Models', icon: 'cpu' },
  { id: 'defaults', label: 'Story defaults', icon: 'feather' },
  { id: 'chat', label: 'Chat', icon: 'message' },
  { id: 'interface', label: 'Interface', icon: 'palette' },
  { id: 'data', label: 'Data', icon: 'folder' }
];
const PANELS = { models: modelsPanel, defaults: defaultsPanel, chat: chatPanel, interface: interfacePanel, data: dataPanel };

/**
 * @param {HTMLElement} el
 * @param {object} app
 * @param {{ query?: { tab?: string } }} params
 */
export async function mount(el, app, params = {}) {
  await app.css('view-settings');
  const want = params.query && params.query.tab;
  const tab = signal(PANELS[want] ? want : 'models');
  const tabs = Tabs({ tabs: TABS, active: tab, prefix: 'settings', ariaLabel: 'Settings sections', class: 'settings-tabs' });
  const panel = h('div.settings-panel', { role: 'tabpanel', tabindex: '-1' });
  let disposePanel = null;

  const offTab = effect(() => {
    const id = tab.get();
    panel.id = tabs.panelId(id);
    panel.setAttribute('aria-labelledby', tabs.tabId(id));
    panel.dataset.tab = id;
    if (typeof disposePanel === 'function') disposePanel();
    disposePanel = null;
    clear(panel);
    const built = PANELS[id](app);
    panel.appendChild(built.el || built);
    disposePanel = built.dispose || null;
    // Keep the URL in step so a reload (or a shared link) returns to the same tab.
    const hash = `#/settings${id === 'models' ? '' : `?tab=${id}`}`;
    if (globalThis.location.hash !== hash && (id !== 'models' || globalThis.location.hash.includes('tab='))) {
      globalThis.history.replaceState(globalThis.history.state, '', `${globalThis.location.pathname}${globalThis.location.search}${hash}`);
    }
  });

  const root = h('div.settings', null,
    h('header.settings-head', null,
      h('h1.settings-title', null, 'Settings'),
      h('p.settings-sub.dim', null, 'Changes save as you make them. API keys stay in this browser and never enter your library or exports.')),
    tabs,
    panel);
  mountNodes(el, root);
  return () => {
    offTab();
    if (typeof disposePanel === 'function') disposePanel();
    clear(el);
  };
}
