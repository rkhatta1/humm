import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { SarvamFinalTranscript } from './sarvam-final-transcript.ts';

describe('Sarvam Final Transcript assembly', () => {
  it('preserves every provider utterance in index order', () => {
    const transcript = new SarvamFinalTranscript();

    assert.equal(transcript.add(1, 'second segment.'), true);
    assert.equal(transcript.add(0, 'First segment'), true);
    assert.equal(transcript.complete(2), 'First segment second segment.');
  });

  it('rejects conflicting or incomplete provider output', () => {
    const conflicting = new SarvamFinalTranscript();
    assert.equal(conflicting.add(0, 'first version'), true);
    assert.equal(conflicting.add(0, 'different version'), false);

    const incomplete = new SarvamFinalTranscript();
    assert.equal(incomplete.add(1, 'missing the first segment'), true);
    assert.equal(incomplete.complete(2), undefined);
  });
});
