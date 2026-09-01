import assert from 'node:assert/strict';
import { it } from 'node:test';

import { SnapshotDelivery } from './app-snapshot-delivery.ts';

it('skips hidden-window updates and refreshes once when shown', () => {
  let visible = false;
  let snapshotBuilds = 0;
  const received: number[] = [];
  const delivery = new SnapshotDelivery({
    getSnapshot: () => {
      snapshotBuilds += 1;
      return snapshotBuilds;
    },
    getTarget: () => ({
      isAvailable: () => true,
      isVisible: () => visible,
      send: (snapshot) => received.push(snapshot),
    }),
  });

  assert.equal(delivery.broadcast(), false);
  assert.equal(snapshotBuilds, 0);
  assert.deepEqual(received, []);

  visible = true;
  assert.equal(delivery.refresh(), true);
  assert.equal(snapshotBuilds, 1);
  assert.deepEqual(received, [1]);
});
