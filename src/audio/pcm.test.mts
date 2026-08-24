import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  downmixToMono,
  encodeLinear16,
  PCM_CHUNK_BYTES,
  PCM_CHUNK_SAMPLES,
  PcmChunker,
} from './pcm.ts';

const decodeLinear16 = (pcm: Uint8Array) => {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  return Array.from(
    { length: pcm.byteLength / Int16Array.BYTES_PER_ELEMENT },
    (_, index) => view.getInt16(index * Int16Array.BYTES_PER_ELEMENT, true),
  );
};

describe('provider-ready PCM conversion', () => {
  it('downmixes every channel into deterministic mono samples', () => {
    assert.deepEqual(
      Array.from(
        downmixToMono([
          Float32Array.of(1, 0.5, -1),
          Float32Array.of(-1, 0.5, 1),
        ]),
      ),
      [0, 0.5, 0],
    );
  });

  it('encodes signed little-endian linear16 edge values', () => {
    const pcm = encodeLinear16([-2, -1, -0.5, 0, 0.5, 1, 2]);

    assert.deepEqual(decodeLinear16(pcm), [
      -32_768,
      -32_768,
      -16_384,
      0,
      16_384,
      32_767,
      32_767,
    ]);
    assert.deepEqual(Array.from(pcm.slice(0, 2)), [0, 128]);
  });

  for (const inputRate of [16_000, 44_100, 48_000]) {
    it(`resamples ${inputRate} Hz input into one exact 40 ms chunk`, () => {
      const inputFrames = Math.round(inputRate * 0.04);
      const input = Float32Array.from(
        { length: inputFrames },
        (_, index) => index / inputFrames,
      );
      const chunks = new PcmChunker(inputRate).push([input]);

      assert.equal(chunks.length, 1);
      assert.equal(chunks[0]?.byteLength, PCM_CHUNK_BYTES);
      assert.equal(decodeLinear16(chunks[0] ?? new Uint8Array()).length, PCM_CHUNK_SAMPLES);
    });
  }

  it('preserves chunk ordering across successive processor inputs', () => {
    const chunker = new PcmChunker(16_000);
    const first = chunker.push([
      Float32Array.from({ length: PCM_CHUNK_SAMPLES }, () => 0.25),
    ]);
    const second = chunker.push([
      Float32Array.from({ length: PCM_CHUNK_SAMPLES }, () => -0.25),
    ]);

    assert.equal(decodeLinear16(first[0] ?? new Uint8Array())[0], 8_192);
    assert.equal(decodeLinear16(second[0] ?? new Uint8Array())[0], -8_192);
  });
});
