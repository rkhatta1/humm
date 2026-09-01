export type SnapshotTarget<T> = {
  isAvailable: () => boolean;
  send: (snapshot: T) => void;
};

type SnapshotDeliveryOptions<T> = {
  getSnapshot: () => T;
  getTarget: () => SnapshotTarget<T> | undefined;
};

export class SnapshotDelivery<T> {
  private readonly options: SnapshotDeliveryOptions<T>;

  constructor(options: SnapshotDeliveryOptions<T>) {
    this.options = options;
  }

  broadcast() {
    return this.send();
  }

  refresh() {
    return this.send();
  }

  private send() {
    const target = this.options.getTarget();
    if (!target?.isAvailable()) return false;
    target.send(this.options.getSnapshot());
    return true;
  }
}
