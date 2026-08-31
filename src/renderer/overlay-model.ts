import type { DictationUpdate } from '../dictation-contract';

export type OverlayPresentation =
  | { kind: 'hidden' }
  | { kind: 'listening' }
  | { kind: 'processing' }
  | { kind: 'success'; dismissAfterMs: 700 }
  | { kind: 'failure'; dismissAfterMs: 1_800 };

export const getOverlayPresentation = (
  dictation?: DictationUpdate,
): OverlayPresentation => {
  if (!dictation || dictation.outcome === 'no-speech') {
    return { kind: 'hidden' };
  }

  switch (dictation.state) {
    case 'starting':
    case 'streaming':
      return { kind: 'listening' };
    case 'finalizing':
      return { kind: 'processing' };
    case 'completed':
      return { dismissAfterMs: 700, kind: 'success' };
    case 'failed':
      return { dismissAfterMs: 1_800, kind: 'failure' };
    case 'idle':
      return { kind: 'hidden' };
  }
};

export const measureLinear16Level = (pcm: ArrayBuffer) => {
  const samples = new Int16Array(pcm);
  if (samples.length === 0) return 0;

  let squareSum = 0;
  for (const sample of samples) {
    const normalized = sample / 32_768;
    squareSum += normalized * normalized;
  }

  const rootMeanSquare = Math.sqrt(squareSum / samples.length);
  return Math.min(1, Math.sqrt(rootMeanSquare) * 1.4);
};
