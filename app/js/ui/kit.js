// Story Forge component kit (SPEC 7.3). Import everything from here:
//   import { h, signal, effect, Button, Modal, StreamText, prose, icon } from './kit.js';
// The implementation is split by responsibility into kit-*.js files; this barrel re-exports them.
// Importing it has no side effects and needs no DOM (document is read lazily on each call).

export {
  h, frag, clear, mount, signal, effect, computed, untrack, isSignal, onCleanup, dispose, uid, cx,
} from './kit-core.js';

export { icon, ICON_NAMES, hasIcon } from './icons.js';

export {
  Button, IconButton, Field, TextInput, TextArea, Select, Toggle, Slider, Chips, Segmented, Tabs,
} from './kit-controls.js';

export { Card, EmptyState, Meter, Spinner, Badge, Kbd, isMac } from './kit-display.js';

export {
  Modal, Drawer, Menu, confirmDialog, promptDialog, toast, prefersReducedMotion, openLayerCount, closeAllLayers,
} from './kit-overlays.js';

export { prose, StreamText } from './kit-stream.js';

export {
  copyText, downloadBlob, pickFile, readFileAsDataUrl, readFileAsText, readFileAsBytes, shortcut,
  parseCombo, matchCombo,
} from './kit-io.js';

export { parseColor, composite, luminance, contrastRatio, accentInk, setAccent } from './kit-color.js';
