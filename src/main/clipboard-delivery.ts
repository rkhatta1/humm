import type { DictationUpdate } from '../dictation-contract.ts';

export type ClipboardDeliveryResult =
  | 'copied'
  | 'pasted'
  | 'ignored'
  | 'failed';

type ClipboardWriter = (text: string) => void | Promise<void>;
type PasteCommand = () => void | Promise<void>;
type ClipboardDeliveryOptions = { autoPaste?: boolean };

export class ClipboardDelivery {
  private lastAttemptedDictationId?: string;
  private queue: Promise<void> = Promise.resolve();
  private readonly paste: PasteCommand;
  private readonly writeText: ClipboardWriter;

  constructor(
    writeText: ClipboardWriter,
    paste: PasteCommand = () => undefined,
  ) {
    this.writeText = writeText;
    this.paste = paste;
  }

  accept(
    update: DictationUpdate,
    options: ClipboardDeliveryOptions = {},
  ): Promise<ClipboardDeliveryResult> {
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
    const delivery = this.queue.then(async () => {
      await this.writeText(transcript);
      if (!options.autoPaste) return 'copied' as const;

      try {
        await this.paste();
        return 'pasted' as const;
      } catch {
        return 'copied' as const;
      }
    });
    this.queue = delivery.then(
      () => undefined,
      () => undefined,
    );

    return delivery.then(
      (result) => result,
      () => 'failed',
    );
  }
}
