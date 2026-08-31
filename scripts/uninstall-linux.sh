#!/usr/bin/env bash
set -euo pipefail

if (( EUID != 0 )); then
  echo "Run as root: sudo ./scripts/uninstall-linux.sh" >&2
  exit 1
fi

systemctl disable --now humm-shortcutd.socket 2>/dev/null || true
systemctl stop humm-shortcutd.service 2>/dev/null || true

rm -rf /opt/humm
rm -f \
  /usr/lib/humm/humm-shortcutd \
  /usr/local/bin/humm \
  /usr/share/applications/humm.desktop \
  /usr/share/pixmaps/humm.png \
  /usr/lib/systemd/system/humm-shortcutd.service \
  /usr/lib/systemd/system/humm-shortcutd.socket \
  /usr/lib/sysusers.d/humm-shortcutd.conf

systemctl daemon-reload

echo "Humm removed. /etc/humm and local user data were preserved."
