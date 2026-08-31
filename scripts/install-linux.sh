#!/usr/bin/env bash
set -euo pipefail

if (( EUID != 0 )); then
  echo "Run as root: sudo ./scripts/install-linux.sh \"\$USER\"" >&2
  exit 1
fi

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
desktop_user="${1:-${SUDO_USER:-}}"

if [[ -z "$desktop_user" || "$desktop_user" == root ]]; then
  echo "Pass the desktop account that will run Humm." >&2
  exit 1
fi
if ! getent passwd "$desktop_user" >/dev/null; then
  echo "Unknown desktop account: $desktop_user" >&2
  exit 1
fi

case "$(uname -m)" in
  x86_64) electron_arch=x64 ;;
  aarch64) electron_arch=arm64 ;;
  *)
    echo "Unsupported architecture: $(uname -m)" >&2
    exit 1
    ;;
esac

app_source="${HUMM_APP_DIR:-$repo_root/out/humm-linux-$electron_arch}"
daemon_source="$repo_root/native/shortcut-daemon/target/release/humm-shortcutd"

if [[ ! -x "$app_source/humm" ]]; then
  echo "Missing packaged app: $app_source/humm" >&2
  echo "Run pnpm package first." >&2
  exit 1
fi
if [[ ! -x "$daemon_source" ]]; then
  echo "Missing shortcut daemon: $daemon_source" >&2
  echo "Run pnpm run build:native first." >&2
  exit 1
fi

desktop_uid="$(id -u "$desktop_user")"
config_temp="$(mktemp)"
trap 'rm -f "$config_temp"' EXIT
printf 'SHORTCUT=CTRL+SHIFT+SPACE\nALLOWED_UID=%s\n' "$desktop_uid" >"$config_temp"

systemctl stop humm-shortcutd.service humm-shortcutd.socket 2>/dev/null || true

install -Dm0644 "$repo_root/packaging/linux/humm-shortcutd.sysusers" \
  /usr/lib/sysusers.d/humm-shortcutd.conf
systemd-sysusers /usr/lib/sysusers.d/humm-shortcutd.conf

install -d -m0755 /opt/humm
cp -a "$app_source/." /opt/humm/
chown -R root:root /opt/humm
chmod 4755 /opt/humm/chrome-sandbox
install -Dm0755 "$daemon_source" /usr/lib/humm/humm-shortcutd
install -Dm0755 "$repo_root/packaging/linux/humm-launcher" /usr/local/bin/humm
install -Dm0644 "$repo_root/packaging/linux/humm.desktop" \
  /usr/share/applications/humm.desktop
install -Dm0644 "$repo_root/assets/logo.png" /usr/share/pixmaps/humm.png

install -Dm0644 "$repo_root/packaging/linux/humm-shortcutd.service" \
  /usr/lib/systemd/system/humm-shortcutd.service
install -Dm0644 "$repo_root/packaging/linux/humm-shortcutd.socket" \
  /usr/lib/systemd/system/humm-shortcutd.socket
install -d -o root -g humm-shortcutd -m0750 /etc/humm
install -o root -g humm-shortcutd -m0640 "$config_temp" \
  /etc/humm/shortcutd.conf

usermod -aG humm "$desktop_user"
systemctl daemon-reload
systemctl enable --now humm-shortcutd.socket

echo "Humm installed for $desktop_user."
echo "Log out and back in once so the humm group membership takes effect."
