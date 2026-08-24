import { PcmChunker } from './audio/pcm';

declare const sampleRate: number;
declare const registerProcessor: (
  name: string,
  processor: typeof AudioWorkletProcessor,
) => void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class PcmCaptureProcessor extends AudioWorkletProcessor {
  private readonly chunker = new PcmChunker(sampleRate);

  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    for (const output of outputs[0] ?? []) output.fill(0);

    const channels = inputs[0] ?? [];
    for (const chunk of this.chunker.push(channels)) {
      this.port.postMessage(chunk.buffer, [chunk.buffer]);
    }

    return true;
  }
}

registerProcessor('humm-pcm-capture', PcmCaptureProcessor);
