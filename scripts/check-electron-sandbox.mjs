import { statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'linux') process.exit(0);

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sandboxHelper = path.join(
  repoRoot,
  'node_modules/electron/dist/chrome-sandbox',
);

let stats;
try {
  stats = statSync(sandboxHelper);
} catch {
  console.error('Electron is not installed. Run pnpm install first.');
  process.exit(1);
}

const mode = stats.mode & 0o7777;
if (stats.uid !== 0 || mode !== 0o4755) {
  console.error(
    'Electron sandbox helper is not root:root 4755. Run pnpm run setup:linux-sandbox.',
  );
  process.exit(1);
}
