// Settings > Chat (0.5.0): what applies to every chat in every world. The global regex scripts
// (core/regex.js, SillyTavern's regex extension) live here; a world adds its own in its chat
// settings and a character card can carry its own.

import { h, Toggle, Segmented, Select } from './kit.js';
import { criticSettings } from '../core/critic.js';
import { RegexScripts } from './regex-editor.js';

function section(title, sub, ...children) {
  return h('section.set-section', null,
    h('header.set-section-head', null, h('h2.set-h', null, title), sub ? h('p.set-sub.dim', null, sub) : null),
    ...children);
}

/**
 * Chat tab.
 * @param {object} app
 */
export function chatPanel(app) {
  const ui = () => app.settings.ui || (app.settings.ui = {});
  const setUi = (k, v) => { ui()[k] = v; return app.saveSettings(); };
  return h('div.set-chat', null,
    section('Messages', 'How each message is drawn in every chat.',
      h('div.set-row', null,
        Toggle({ checked: ui().messageTimes !== false, label: 'Show when each message was written', class: 'set-chat-times', onChange: (b) => setUi('messageTimes', b) })),
      h('div.set-row', null,
        h('span.set-label', null, "The model's thoughts (reasoning models)"),
        Segmented({
          size: 'sm', ariaLabel: "The model's thoughts", class: 'set-chat-thoughts',
          value: ['open', 'hidden'].includes(ui().thoughts) ? ui().thoughts : 'folded',
          options: [{ value: 'folded', label: 'Folded' }, { value: 'open', label: 'Open' }, { value: 'hidden', label: 'Hidden' }],
          onChange: (v) => setUi('thoughts', v)
        }))),
    section('Second opinion', 'After each reply, quick checks look for an assistant refusing or lecturing, a softened scene, your turn taken, '
      + 'the chat format broken, a cut-off reply, repetition and stock phrases. With a second-opinion model set (Settings > Models; the Backroom forge), '
      + 'it also reads the reply against the character sheet and the recent chat. Explicit content is never flagged. It never blocks or changes a reply.',
    h('div.set-row', null,
      Segmented({
        size: 'sm', ariaLabel: 'Second opinion', class: 'set-critic-mode',
        value: criticSettings(app.settings).mode,
        options: [
          { value: 'off', label: 'Off' },
          { value: 'flag', label: 'Show problems', title: 'A badge on the reply; "Fix with notes" writes it again' },
          { value: 'fix', label: 'Fix automatically', title: 'A serious problem on the last reply: it is written again once, as a new version' }
        ],
        onChange: (v) => { app.settings.critic = { ...(app.settings.critic || {}), mode: v }; return app.saveSettings(); }
      })),
    h('div.set-row', null,
      h('span.set-label', null, 'Wait for the second-opinion model at most'),
      Select({
        size: 'sm', ariaLabel: 'Second opinion time limit', class: 'set-critic-timeout',
        value: Math.round(criticSettings(app.settings).timeoutMs / 1000),
        options: [30, 60, 90, 180, 300].map((n) => ({ value: n, label: `${n} s` })),
        onChange: (v) => { app.settings.critic = { ...(app.settings.critic || {}), timeoutSec: v }; return app.saveSettings(); }
      }))),
    section('Regex scripts', 'Find-and-replace rules that run on every chat: on what you send, on replies, on reasoning and on lore. '
      + 'Each one can change the kept text, only what is shown, or only what the model sees. Scripts from SillyTavern import as they are.',
    RegexScripts(app, {
      title: 'Every world', exportName: 'storyforge-regex',
      sub: 'Run first, in this order; a world\'s own scripts follow, then the chat preset\'s and the character\'s once allowed.',
      empty: 'No global scripts. Add one, or import SillyTavern regex files (the Regex extension\'s export, or a settings.json import).',
      get: () => app.settings.regexScripts || [],
      set: (list) => { app.settings.regexScripts = list; return app.saveSettings(); }
    })));
}
