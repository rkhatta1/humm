import pcmCaptureWorkletUrl from '../pcm-capture-worklet.ts?worker&url';

import { PCM_CHUNK_BYTES } from '../audio/pcm';
import type { DictationAudio } from '../dictation-contract';
import { MicrophoneRuntime } from './microphone-runtime';

type MicrophoneCaptureOptions = {
  dictationId: string;
  onAudio: (audio: DictationAudio) => void;
  onFailure: () => void;
};

const stopTracks = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop();
};

export const microphoneRuntime = new MicrophoneRuntime<AudioContext>({
  createContext: () => new AudioContext({ latencyHint: 'interactive' }),
  moduleUrl: pcmCaptureWorkletUrl,
});

export class MicrophoneCapture {
  private readonly options: MicrophoneCaptureOptions;
  private stream: MediaStream | undefined;
  private source: MediaStreamAudioSourceNode | undefined;
  private worklet: AudioWorkletNode | undefined;
  private sink: GainNode | undefined;
  private sequence = 0;
  private stopped = false;

  constructor(options: MicrophoneCaptureOptions) {
    this.options = options;
  }

  async start() {
    const startedAt = performance.now();
    let stage = 'media';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          autoGainControl: true,
          channelCount: { ideal: 1 },
          echoCancellation: true,
          noiseSuppression: true,
        },
        video: false,
      });

      if (this.stopped) {
        stopTracks(stream);
        return;
      }

      this.stream = stream;
      const mediaReadyAt = performance.now();
      stage = 'runtime';
      const context = await microphoneRuntime.prepare();
      const runtimeReadyAt = performance.now();

      if (this.stopped) return;

      stage = 'graph';
      const source = context.createMediaStreamSource(stream);
      const worklet = new AudioWorkletNode(context, 'humm-pcm-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      const sink = context.createGain();
      sink.gain.value = 0;

      this.source = source;
      this.worklet = worklet;
      this.sink = sink;
      worklet.port.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (
          this.stopped ||
          !(data instanceof ArrayBuffer) ||
          data.byteLength !== PCM_CHUNK_BYTES
        ) {
          return;
        }

        this.options.onAudio({
          dictationId: this.options.dictationId,
          sequence: this.sequence,
          pcm: data,
        });
        this.sequence += 1;
      };
      worklet.onprocessorerror = () => this.fail();

      source.connect(worklet).connect(sink).connect(context.destination);
      stage = 'resume';
      await context.resume();
      const readyAt = performance.now();
      console.info(
        `[Humm][capture] ready mediaMs=${Math.round(mediaReadyAt - startedAt)} runtimeMs=${Math.round(runtimeReadyAt - mediaReadyAt)} graphMs=${Math.round(readyAt - runtimeReadyAt)} totalMs=${Math.round(readyAt - startedAt)}`,
      );
    } catch {
      console.warn(
        `[Humm][capture] failed stage=${stage} durationMs=${Math.round(performance.now() - startedAt)}`,
      );
      this.fail();
    }
  }

  stop() {
    if (this.stopped) return;

    this.stopped = true;
    if (this.worklet) {
      this.worklet.port.onmessage = null;
      this.worklet.onprocessorerror = null;
      this.worklet.disconnect();
    }
    this.source?.disconnect();
    this.sink?.disconnect();
    if (this.stream) stopTracks(this.stream);
  }

  private fail() {
    if (this.stopped) return;

    this.stop();
    this.options.onFailure();
  }
}
