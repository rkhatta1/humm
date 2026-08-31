export class ShortcutClearGate {
  private isClear = true;
  private waiters = new Set<() => void>();

  block() {
    this.isClear = false;
  }

  clear() {
    if (this.isClear) return;

    this.isClear = true;
    for (const resolve of this.waiters) resolve();
    this.waiters.clear();
  }

  wait() {
    if (this.isClear) return Promise.resolve();

    return new Promise<void>((resolve) => this.waiters.add(resolve));
  }
}
