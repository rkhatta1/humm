import assert from 'node:assert/strict';
import { it } from 'node:test';

import { sendPasteChord } from './portal-paste-chord.js';

it('sends the Linux paste chord as physical keycodes', async () => {
  const events: Array<[keycode: number, state: number]> = [];

  await sendPasteChord(async (keycode: number, state: number) => {
    events.push([keycode, state]);
  });

  assert.deepEqual(events, [
    [42, 1],
    [110, 1],
    [110, 0],
    [42, 0],
  ]);
});
