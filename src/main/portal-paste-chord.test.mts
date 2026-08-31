import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { it } from 'node:test';

import { sendPasteChord } from './portal-paste-chord.js';

const capturePasteChord = async (activeApplication?: string) => {
  const events: Array<{ at: number; keycode: number; state: number }> = [];

  await sendPasteChord(
    async (keycode: number, state: number) => {
      events.push({ at: performance.now(), keycode, state });
    },
    activeApplication,
  );

  return events;
};

it('sends paced Shift+Insert when Codex is focused', async () => {
  const events = await capturePasteChord('Codex');

  assert.deepEqual(
    events.map(({ keycode, state }) => [keycode, state]),
    [
    [42, 1],
    [110, 1],
    [110, 0],
    [42, 0],
    ],
  );

  const gaps = events.slice(1).map((event, index) => event.at - events[index].at);
  assert.ok(gaps[0] >= 20, `modifier lead-in was ${gaps[0]} ms`);
  assert.ok(gaps[1] >= 40, `Insert hold was ${gaps[1]} ms`);
  assert.ok(gaps[2] >= 20, `modifier release gap was ${gaps[2]} ms`);
});

it('sends paced Ctrl+Shift+V when the focused application is unknown', async () => {
  const events = await capturePasteChord();

  assert.deepEqual(
    events.map(({ keycode, state }) => [keycode, state]),
    [
      [29, 1],
      [42, 1],
      [47, 1],
      [47, 0],
      [42, 0],
      [29, 0],
    ],
  );

  const gaps = events.slice(1).map((event, index) => event.at - events[index].at);
  assert.ok(gaps[0] >= 20, `Ctrl lead-in was ${gaps[0]} ms`);
  assert.ok(gaps[1] >= 20, `Shift lead-in was ${gaps[1]} ms`);
  assert.ok(gaps[2] >= 40, `V hold was ${gaps[2]} ms`);
  assert.ok(gaps[3] >= 20, `Shift release gap was ${gaps[3]} ms`);
  assert.ok(gaps[4] >= 20, `Ctrl release gap was ${gaps[4]} ms`);
});
