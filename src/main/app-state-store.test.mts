import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, it } from 'node:test';

import { AppStateStore } from './app-state-store.ts';

const directories: string[] = [];

after(async () => {
  await Promise.all(
    directories.map((directory) => rm(directory, { recursive: true })),
  );
});

it('persists settings and keeps only the latest 100 transcripts', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'humm-state-'));
  directories.push(directory);
  const filePath = path.join(directory, 'state.json');
  const store = await AppStateStore.open(filePath);
  assert.equal(store.snapshot().settings.transcriptRefinementEnabled, true);

  await store.updateSettings({
    autoPaste: true,
    shortcut: 'CTRL+ALT+SPACE',
    transcriptRefinementEnabled: false,
  });
  for (let index = 0; index < 101; index += 1) {
    await store.addTranscript({
      id: String(index),
      text: `Transcript ${index}`,
      createdAt: new Date(1_800_000_000_000 + index).toISOString(),
    });
  }

  const reopened = await AppStateStore.open(filePath);
  const snapshot = reopened.snapshot();
  assert.equal(snapshot.history.length, 100);
  assert.equal(snapshot.history[0]?.id, '100');
  assert.equal(snapshot.history.at(-1)?.id, '1');
  assert.equal(snapshot.settings.shortcut, 'CTRL+ALT+SPACE');
  assert.equal(snapshot.settings.autoPaste, true);
  assert.equal(snapshot.settings.transcriptRefinementEnabled, false);
  assert.equal(JSON.parse(await readFile(filePath, 'utf8')).version, 1);
});
