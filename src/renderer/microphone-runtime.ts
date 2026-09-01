export type AudioRuntimeContext = {
  audioWorklet: { addModule: (url: string) => Promise<void> };
  close: () => Promise<void>;
  state: string;
};

type MicrophoneRuntimeOptions<T extends AudioRuntimeContext> = {
  createContext: () => T;
  moduleUrl: string;
};

export class MicrophoneRuntime<T extends AudioRuntimeContext> {
  private readonly options: MicrophoneRuntimeOptions<T>;
  private contextPromise: Promise<T> | undefined;

  constructor(options: MicrophoneRuntimeOptions<T>) {
    this.options = options;
  }

  async prepare(): Promise<T> {
    const existing = this.contextPromise;
    if (existing) {
      const context = await existing;
      if (context.state !== 'closed') return context;
      this.contextPromise = undefined;
    }

    const pending = Promise.resolve().then(async () => {
      const context = this.options.createContext();
      try {
        await context.audioWorklet.addModule(this.options.moduleUrl);
        return context;
      } catch (error) {
        await context.close().catch(() => undefined);
        throw error;
      }
    });
    this.contextPromise = pending;
    try {
      return await pending;
    } catch (error) {
      if (this.contextPromise === pending) this.contextPromise = undefined;
      throw error;
    }
  }

  async dispose() {
    const pending = this.contextPromise;
    this.contextPromise = undefined;
    if (!pending) return;
    const context = await pending.catch(() => undefined);
    if (context?.state !== 'closed') await context?.close();
  }
}
