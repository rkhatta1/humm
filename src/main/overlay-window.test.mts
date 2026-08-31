import assert from 'node:assert/strict';
import { it } from 'node:test';

import { getOverlayBounds } from './overlay-window.ts';

it('places the compact overlay at the bottom center of the work area', () => {
  assert.deepEqual(
    getOverlayBounds({ height: 1_080, width: 1_920, x: -1_920, y: 0 }),
    { height: 64, width: 176, x: -1_048, y: 944 },
  );
});
