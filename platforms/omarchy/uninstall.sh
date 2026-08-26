#!/usr/bin/env bash
set -euo pipefail

target="${XDG_CONFIG_HOME:-$HOME/.config}/omarchy/plugins/lordfirehawk.model-usage"

if command -v omarchy >/dev/null; then
  omarchy plugin disable lordfirehawk.model-usage 2>/dev/null || true
fi
rm -rf "$target"
if command -v omarchy-shell >/dev/null; then
  omarchy-shell shell rescanPlugins || true
fi

echo "Removed the Model Usage Omarchy panel."
