#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
uuid="model-usage@lordfirehawk"
source_dir="$root/$uuid"
target="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid"

command -v gnome-extensions >/dev/null || {
  echo "Install GNOME Shell extension tools first: sudo apt install gnome-shell-extensions" >&2
  exit 1
}

rm -rf "$target"
mkdir -p "$target"
cp -a "$source_dir/." "$target/"
gnome-extensions enable "$uuid" || true

echo "Installed $uuid at $target"
echo "On Wayland, log out and back in if the indicator does not appear immediately."
echo "Model Usage must be running at http://127.0.0.1:3999."
