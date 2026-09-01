import assert from 'node:assert/strict';
import { it } from 'node:test';

import { SnapshotDelivery } from './app-snapshot-delivery.ts';

it('broadcasts ledger updates whenever the renderer remains available', () => {
  let snapshotBuilds = 0;
  const received: number[] = [];
  const delivery = new SnapshotDelivery({
    getSnapshot: () => {
      snapshotBuilds += 1;
      return snapshotBuilds;
    },
    getTarget: () => ({
      isAvailable: () => true,
      send: (snapshot) => received.push(snapshot),
    }),
  });

  assert.equal(delivery.broadcast(), true);
  assert.equal(snapshotBuilds, 1);
  assert.deepEqual(received, [1]);
});
