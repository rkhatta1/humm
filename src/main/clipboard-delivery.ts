import type { DictationUpdate } from '../dictation-contract.ts';

export type ClipboardDeliveryResult = 'copied' | 'ignored' | 'failed';

type ClipboardWriter = (text: string) => void | Promise<void>;

export class ClipboardDelivery {
  private lastAttemptedDictationId?: string;
  private queue: Promise<void> = Promise.resolve();
  private readonly writeText: ClipboardWriter;

  constructor(writeText: ClipboardWriter) {
    this.writeText = writeText;
  }

  accept(update: DictationUpdate): Promise<ClipboardDeliveryResult> {
    const transcript = update.finalTranscript;

    if (
      update.state !== 'completed' ||
      transcript === undefined ||
      transcript.trim().length === 0 ||
      update.dictationId === this.lastAttemptedDictationId
    ) {
      return Promise.resolve('ignored');
    }

    this.lastAttemptedDictationId = update.dictationId;
    const write = this.queue.then(() => this.writeText(transcript));
    this.queue = write.catch(() => undefined);

    return write.then(
      () => 'copied',
      () => 'failed',
    );
  }
}
