export type SnapshotTarget<T> = {
  isAvailable: () => boolean;
  isVisible: () => boolean;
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
    return this.send(true);
  }

  refresh() {
    return this.send(false);
  }

  private send(requireVisible: boolean) {
    const target = this.options.getTarget();
    if (
      !target?.isAvailable() ||
      (requireVisible && !target.isVisible())
    ) {
      return false;
    }
    target.send(this.options.getSnapshot());
    return true;
  }
}
