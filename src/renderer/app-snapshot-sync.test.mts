import assert from 'node:assert/strict';
import { it } from 'node:test';

import { mergeSettingsDraft } from './app-snapshot-sync.ts';

const savedSettings = {
  shortcut: 'CTRL+SHIFT+SPACE',
  autoPaste: false,
  transcriptRefinementEnabled: true,
};

it('preserves an unsaved Settings draft when a snapshot arrives', () => {
  const draft = {
    ...savedSettings,
    transcriptRefinementEnabled: false,
  };

  assert.deepEqual(mergeSettingsDraft(draft, savedSettings, true), draft);
  assert.deepEqual(mergeSettingsDraft(draft, savedSettings, false), savedSettings);
  assert.deepEqual(mergeSettingsDraft(undefined, savedSettings, true), savedSettings);
});
