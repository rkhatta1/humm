export const PCM_SAMPLE_RATE = 16_000;
export const PCM_CHUNK_SAMPLES = 640;
export const PCM_CHUNK_BYTES = PCM_CHUNK_SAMPLES * Int16Array.BYTES_PER_ELEMENT;

export const downmixToMono = (
  channels: readonly Float32Array[],
): Float32Array => {
  if (channels.length === 0) return new Float32Array();

  const frameCount = Math.min(...channels.map(({ length }) => length));
  const mono = new Float32Array(frameCount);

  for (let frame = 0; frame < frameCount; frame += 1) {
    let sum = 0;
    for (const channel of channels) sum += channel[frame] ?? 0;
    mono[frame] = sum / channels.length;
  }

  return mono;
};

export const encodeLinear16 = (samples: readonly number[]): Uint8Array => {
  const pcm = new ArrayBuffer(samples.length * Int16Array.BYTES_PER_ELEMENT);
  const view = new DataView(pcm);

  samples.forEach((sample, index) => {
    const clamped = Math.max(-1, Math.min(1, sample));
    const scaled =
      clamped < 0 ? Math.round(clamped * 32_768) : Math.round(clamped * 32_767);
    view.setInt16(index * Int16Array.BYTES_PER_ELEMENT, scaled, true);
  });

  return new Uint8Array(pcm);
};

export class PcmChunker {
  private readonly sourceStep: number;
  private readonly input: number[] = [];
  private readonly output: number[] = [];
  private inputStart = 0;
  private nextSourcePosition = 0;

  constructor(inputSampleRate: number) {
    if (!Number.isFinite(inputSampleRate) || inputSampleRate < PCM_SAMPLE_RATE) {
      throw new Error('Input sample rate must be at least 16 kHz');
    }

    this.sourceStep = inputSampleRate / PCM_SAMPLE_RATE;
  }

  push(channels: readonly Float32Array[]) {
    const mono = downmixToMono(channels);
    this.input.push(...mono);
    const chunks: Uint8Array[] = [];
    const inputEnd = this.inputStart + this.input.length;

    while (this.nextSourcePosition < inputEnd) {
      const leftIndex = Math.floor(this.nextSourcePosition);
      const fraction = this.nextSourcePosition - leftIndex;

      if (fraction > Number.EPSILON && leftIndex + 1 >= inputEnd) break;

      const left = this.input[leftIndex - this.inputStart];
      if (left === undefined) break;
      const right = this.input[leftIndex + 1 - this.inputStart] ?? left;
      this.output.push(left + (right - left) * fraction);
      this.nextSourcePosition += this.sourceStep;

      if (this.output.length === PCM_CHUNK_SAMPLES) {
        chunks.push(encodeLinear16(this.output));
        this.output.length = 0;
      }
    }

    const discardCount = Math.min(
      this.input.length,
      Math.max(0, Math.floor(this.nextSourcePosition) - this.inputStart),
    );
    this.input.splice(0, discardCount);
    this.inputStart += discardCount;

    return chunks;
  }
}
