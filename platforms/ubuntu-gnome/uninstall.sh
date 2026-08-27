#!/usr/bin/env bash
set -euo pipefail

uuid="model-usage@lordfirehawk"
target="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid"

gnome-extensions disable "$uuid" 2>/dev/null || true
rm -rf "$target"
echo "Removed $uuid."
