import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DictationSession,
  type DictationProviderEvents,
  type DictationProviderTransport,
  type DictationUpdate,
} from './dictation-session.ts';

const DICTATION_ID = '7c70db92-e033-4c54-9ac1-2fd586580d84';

class ControlledProviderTransport implements DictationProviderTransport {
  events: DictationProviderEvents | undefined;
  readonly operations: string[] = [];

  start(events: DictationProviderEvents) {
    this.operations.push('start');
    this.events = events;
  }

  finish() {
    this.operations.push('finish');
  }

  sendAudio(pcm: Uint8Array) {
    this.operations.push(`audio:${pcm[0] ?? 'empty'}`);
  }

  dispose() {
    this.operations.push('dispose');
  }

  ready() {
    this.events?.onReady();
  }

  partial(transcript: string) {
    this.events?.onPartial(transcript);
  }

  final(transcript: string) {
    this.events?.onFinal(transcript);
  }

  fail(category: Parameters<DictationProviderEvents['onFailure']>[0] = 'provider') {
    this.events?.onFailure(category);
  }
}

const distinctStates = (updates: readonly DictationUpdate[]) =>
  updates
    .map(({ state }) => state)
    .filter((state, index, states) => state !== states[index - 1]);

describe('DictationSession', () => {
  it('drives one ordered partial-to-final Dictation with monotonic timing', async () => {
    let now = 100;
    const transport = new ControlledProviderTransport();
    const updates: DictationUpdate[] = [];
    const session = new DictationSession({
      dictationId: DICTATION_ID,
      transport,
      now: () => now,
      onUpdate: (update) => updates.push(update),
    });

    await session.start();
    now = 108;
    transport.ready();
    now = 112;
    assert.equal(session.acceptAudio(0, Uint8Array.of(7)), true);
    now = 121;
    transport.partial('simulated partial');
    now = 134;
    await session.stop();
    now = 155;
    transport.final('simulated final');

    assert.deepEqual(distinctStates(updates), [
      'starting',
      'streaming',
      'finalizing',
      'completed',
    ]);
    assert.deepEqual(transport.operations, [
      'start',
      'audio:7',
      'finish',
      'dispose',
    ]);

    const partial = updates.find(
      ({ partialTranscript }) => partialTranscript === 'simulated partial',
    );
    assert.equal(partial?.dictationId, DICTATION_ID);
    assert.equal(partial?.finalTranscript, undefined);

    const completed = updates.at(-1);
    assert.deepEqual(completed, {
      dictationId: DICTATION_ID,
      state: 'completed',
      finalTranscript: 'simulated final',
      timeline: {
        press: 0,
        firstAudio: 12,
        firstPartial: 21,
        release: 34,
        final: 55,
      },
    });
  });

  it('rejects out-of-order and post-terminal provider events and cleans up once', async () => {
    let now = 500;
    const transport = new ControlledProviderTransport();
    const updates: DictationUpdate[] = [];
    const session = new DictationSession({
      dictationId: DICTATION_ID,
      transport,
      now: () => now,
      onUpdate: (update) => updates.push(update),
    });

    await session.start();
    transport.partial('too early');
    transport.final('too early');
    transport.ready();
    now = 510;
    session.acceptAudio(0, Uint8Array.of(3));
    transport.partial('current partial');
    transport.final('premature final');
    now = 520;
    await session.stop();
    now = 530;
    transport.final('current final');

    const terminalUpdateCount = updates.length;
    transport.partial('stale partial');
    transport.final('stale final');
    transport.fail();
    session.dispose();

    assert.equal(updates.length, terminalUpdateCount);
    assert.equal(
      updates.some(({ partialTranscript }) => partialTranscript === 'too early'),
      false,
    );
    assert.equal(
      updates.some(({ finalTranscript }) => finalTranscript === 'too early'),
      false,
    );
    assert.equal(
      updates.some(
        ({ finalTranscript }) => finalTranscript === 'premature final',
      ),
      false,
    );
    assert.deepEqual(transport.operations, [
      'start',
      'audio:3',
      'finish',
      'dispose',
    ]);
    await assert.rejects(() => session.start(), /already started/i);
  });

  it('buffers startup audio, rejects disorder, and drains in order when ready', async () => {
    let now = 1_000;
    const transport = new ControlledProviderTransport();
    const updates: DictationUpdate[] = [];
    const session = new DictationSession({
      dictationId: DICTATION_ID,
      transport,
      now: () => now,
      onUpdate: (update) => updates.push(update),
    });

    await session.start();
    now = 1_010;
    assert.equal(session.acceptAudio(0, Uint8Array.of(10)), true);
    assert.equal(session.acceptAudio(2, Uint8Array.of(99)), false);
    assert.equal(session.acceptAudio(1, Uint8Array.of(11)), true);
    assert.deepEqual(transport.operations, ['start']);

    now = 1_020;
    transport.ready();

    assert.deepEqual(transport.operations, ['start', 'audio:10', 'audio:11']);
    assert.equal(updates.at(-1)?.state, 'streaming');
    assert.equal(updates.at(-1)?.timeline.firstAudio, 10);
    session.dispose();
  });

  it('latches release during startup and finalizes buffered audio after readiness', async () => {
    const transport = new ControlledProviderTransport();
    const updates: DictationUpdate[] = [];
    const session = new DictationSession({
      dictationId: DICTATION_ID,
      transport,
      now: () => 0,
      onUpdate: (update) => updates.push(update),
    });

    await session.start();
    session.acceptAudio(0, Uint8Array.of(21));
    await session.stop();
    assert.deepEqual(transport.operations, ['start']);

    transport.ready();
    assert.deepEqual(transport.operations, ['start', 'audio:21', 'finish']);
    assert.equal(updates.at(-1)?.state, 'finalizing');
    session.dispose();
  });

  it('bounds finalization and treats partial-only output as failure', async () => {
    const transport = new ControlledProviderTransport();
    const updates: DictationUpdate[] = [];
    const session = new DictationSession({
      dictationId: DICTATION_ID,
      transport,
      now: () => 0,
      onUpdate: (update) => updates.push(update),
      finalizationTimeoutMs: 5,
    });

    await session.start();
    transport.ready();
    session.acceptAudio(0, Uint8Array.of(1));
    transport.partial('partial without a final');
    await session.stop();
    await new Promise((resolve) => setTimeout(resolve, 15));

    assert.equal(updates.at(-1)?.state, 'failed');
    assert.equal(updates.at(-1)?.error, 'finalization');
    assert.deepEqual(transport.operations, [
      'start',
      'audio:1',
      'finish',
      'dispose',
    ]);
  });

  it('fails once without reconnecting and ignores late provider events', async () => {
    const transport = new ControlledProviderTransport();
    const updates: DictationUpdate[] = [];
    const session = new DictationSession({
      dictationId: DICTATION_ID,
      transport,
      now: () => 0,
      onUpdate: (update) => updates.push(update),
    });

    await session.start();
    transport.fail('connection');
    const terminalUpdateCount = updates.length;
    transport.ready();
    transport.partial('late partial');
    transport.final('late final');
    transport.fail('provider');

    assert.deepEqual(updates.at(-1), {
      dictationId: DICTATION_ID,
      state: 'failed',
      error: 'connection',
      timeline: { press: 0 },
    });
    assert.equal(updates.length, terminalUpdateCount);
    assert.deepEqual(transport.operations, ['start', 'dispose']);
  });

  it('treats a valid empty provider final as non-error No Speech', async () => {
    let now = 0;
    const transport = new ControlledProviderTransport();
    const updates: DictationUpdate[] = [];
    const session = new DictationSession({
      dictationId: DICTATION_ID,
      transport,
      now: () => now,
      onUpdate: (update) => updates.push(update),
    });

    await session.start();
    transport.ready();
    session.acceptAudio(0, Uint8Array.of(1));
    transport.partial('noise');
    await session.stop();
    now = 25;
    transport.final('');

    assert.deepEqual(updates.at(-1), {
      dictationId: DICTATION_ID,
      state: 'completed',
      outcome: 'no-speech',
      timeline: {
        press: 0,
        firstAudio: 0,
        firstPartial: 0,
        release: 0,
        final: 25,
      },
    });
    assert.deepEqual(transport.operations, [
      'start',
      'audio:1',
      'finish',
      'dispose',
    ]);
  });

  it('completes release without captured PCM as non-error No Speech', async () => {
    const transport = new ControlledProviderTransport();
    const updates: DictationUpdate[] = [];
    const session = new DictationSession({
      dictationId: DICTATION_ID,
      transport,
      now: () => 0,
      onUpdate: (update) => updates.push(update),
    });

    await session.start();
    await session.stop();
    transport.ready();

    assert.deepEqual(updates.at(-1), {
      dictationId: DICTATION_ID,
      state: 'completed',
      outcome: 'no-speech',
      timeline: { press: 0, release: 0 },
    });
    assert.deepEqual(transport.operations, ['start', 'dispose']);
  });

  it('fails startup after the bounded timeout and releases transport state', async () => {
    const transport = new ControlledProviderTransport();
    const updates: DictationUpdate[] = [];
    const session = new DictationSession({
      dictationId: DICTATION_ID,
      transport,
      now: () => 0,
      onUpdate: (update) => updates.push(update),
      startupTimeoutMs: 5,
    });

    await session.start();
    session.acceptAudio(0, Uint8Array.of(1));
    await new Promise((resolve) => setTimeout(resolve, 15));

    assert.equal(updates.at(-1)?.state, 'failed');
    assert.equal(updates.at(-1)?.error, 'startup');
    assert.deepEqual(transport.operations, ['start', 'dispose']);
  });

  it('never retains more than five seconds of provider-ready PCM', async () => {
    const transport = new ControlledProviderTransport();
    const updates: DictationUpdate[] = [];
    const session = new DictationSession({
      dictationId: DICTATION_ID,
      transport,
      now: () => 0,
      onUpdate: (update) => updates.push(update),
    });
    const fortyMilliseconds = new Uint8Array(1_280);

    await session.start();
    for (let sequence = 0; sequence < 125; sequence += 1) {
      assert.equal(session.acceptAudio(sequence, fortyMilliseconds), true);
    }
    assert.equal(session.acceptAudio(125, fortyMilliseconds), false);

    assert.equal(updates.at(-1)?.state, 'failed');
    assert.equal(updates.at(-1)?.error, 'startup');
    assert.deepEqual(transport.operations, ['start', 'dispose']);
  });
});
