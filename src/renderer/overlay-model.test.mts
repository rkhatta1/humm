import assert from 'node:assert/strict';
import { it } from 'node:test';

import type { DictationUpdate } from '../dictation-contract.ts';
import {
  getOverlayPresentation,
  measureLinear16Level,
} from './overlay-model.ts';

const update = (
  state: DictationUpdate['state'],
  extra: Partial<DictationUpdate> = {},
): DictationUpdate => ({
  dictationId: 'dictation-1',
  state,
  timeline: { press: 0 },
  ...extra,
});

it('maps the Dictation lifecycle into the approved overlay states', () => {
  assert.deepEqual(
    [
      getOverlayPresentation(),
      getOverlayPresentation(update('starting')),
      getOverlayPresentation(update('streaming')),
      getOverlayPresentation(update('finalizing')),
      getOverlayPresentation(update('completed')),
      getOverlayPresentation(update('failed')),
      getOverlayPresentation(update('completed', { outcome: 'no-speech' })),
    ],
    [
      { kind: 'hidden' },
      { kind: 'listening' },
      { kind: 'listening' },
      { kind: 'processing' },
      { dismissAfterMs: 700, kind: 'success' },
      { dismissAfterMs: 1_800, kind: 'failure' },
      { kind: 'hidden' },
    ],
  );
});

it('normalizes linear16 PCM into a bounded waveform level', () => {
  const silence = new Int16Array(640);
  const speech = new Int16Array(640).fill(2_048);
  const fullScale = new Int16Array(640).fill(32_767);

  assert.equal(measureLinear16Level(silence.buffer), 0);
  assert.ok(measureLinear16Level(speech.buffer) > 0);
  assert.ok(measureLinear16Level(speech.buffer) < 1);
  assert.equal(measureLinear16Level(fullScale.buffer), 1);
});
