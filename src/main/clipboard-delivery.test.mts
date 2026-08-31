import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { DictationUpdate } from '../dictation-contract.ts';
import { ClipboardDelivery } from './clipboard-delivery.ts';

const update = (
  dictationId: string,
  state: DictationUpdate['state'],
  fields: Partial<DictationUpdate> = {},
): DictationUpdate => ({
  dictationId,
  state,
  timeline: { press: 0 },
  ...fields,
});

describe('Clipboard Delivery', () => {
  it('copies one successful Final Transcript and ignores every non-final outcome', async () => {
    const writes: string[] = [];
    const delivery = new ClipboardDelivery(async (text) => {
      writes.push(text);
    });

    const ignored = [
      update('partial', 'streaming', {
        partialTranscript: 'mutable preview',
      }),
      update('silence', 'completed', { outcome: 'no-speech' }),
      update('failure', 'failed', { error: 'provider' }),
    ];
    for (const candidate of ignored) {
      assert.equal(await delivery.accept(candidate), 'ignored');
    }

    const completed = update('success', 'completed', {
      finalTranscript: 'Exact Final Transcript',
    });
    assert.equal(await delivery.accept(completed), 'copied');
    assert.equal(await delivery.accept(completed), 'ignored');
    assert.deepEqual(writes, ['Exact Final Transcript']);
  });

  it('isolates a clipboard failure and still delivers the next Final Transcript', async () => {
    const attempts: string[] = [];
    let shouldFail = true;
    const delivery = new ClipboardDelivery(async (text) => {
      attempts.push(text);
      if (shouldFail) {
        shouldFail = false;
        throw new Error('clipboard unavailable');
      }
    });

    assert.equal(
      await delivery.accept(
        update('first', 'completed', {
          finalTranscript: 'First Final Transcript',
        }),
      ),
      'failed',
    );
    assert.equal(
      await delivery.accept(
        update('second', 'completed', {
          finalTranscript: 'Second Final Transcript',
        }),
      ),
      'copied',
    );
    assert.deepEqual(attempts, [
      'First Final Transcript',
      'Second Final Transcript',
    ]);
  });
});
