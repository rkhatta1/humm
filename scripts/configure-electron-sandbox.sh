#!/usr/bin/env bash
set -euo pipefail

if (( EUID != 0 )); then
  echo "Run through: pnpm run setup:linux-sandbox" >&2
  exit 1
fi

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
sandbox_helper="$repo_root/node_modules/electron/dist/chrome-sandbox"

if [[ ! -f "$sandbox_helper" || -L "$sandbox_helper" ]]; then
  echo "Electron sandbox helper not found. Run pnpm install first." >&2
  exit 1
fi

chown root:root "$sandbox_helper"
chmod 4755 "$sandbox_helper"

owner_mode="$(stat -c '%U:%G %a' "$sandbox_helper")"
if [[ "$owner_mode" != "root:root 4755" ]]; then
  echo "Electron sandbox helper setup failed: $owner_mode" >&2
  exit 1
fi

echo "Electron sandbox helper configured: $owner_mode"
