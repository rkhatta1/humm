import assert from 'node:assert/strict';
import { it } from 'node:test';

import {
  parseShortcut,
  shortcutFromKeyboardInput,
} from './shortcut.ts';

it('normalizes a supported modifier chord for display and evdev delivery', () => {
  assert.deepEqual(parseShortcut('shift+ctrl+space'), {
    canonical: 'CTRL+SHIFT+SPACE',
    display: 'Ctrl + Shift + Space',
    evdevCode: 57,
    modifierMask: 5,
  });
  assert.equal(parseShortcut('SPACE'), undefined);
  assert.equal(
    shortcutFromKeyboardInput({
      code: 'KeyH',
      ctrlKey: true,
      altKey: true,
      shiftKey: false,
      metaKey: false,
    })?.canonical,
    'CTRL+ALT+H',
  );
});
