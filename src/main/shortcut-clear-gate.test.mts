import assert from 'node:assert/strict';
import { it } from 'node:test';

import { ShortcutClearGate } from './shortcut-clear-gate.ts';

it('holds automatic paste until every shortcut key is released', async () => {
  const gate = new ShortcutClearGate();
  let pasted = false;

  gate.block();
  const paste = gate.wait().then(() => {
    pasted = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pasted, false);

  gate.clear();
  await paste;
  assert.equal(pasted, true);
});
