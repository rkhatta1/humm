import type { HummBridge } from './dictation-contract';

declare global {
  interface Window {
    humm: HummBridge;
  }
}

export {};
