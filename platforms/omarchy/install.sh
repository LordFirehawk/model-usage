#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source_dir="$root/plugin"
target="${XDG_CONFIG_HOME:-$HOME/.config}/omarchy/plugins/lordfirehawk.model-usage"
backup_root="${XDG_STATE_HOME:-$HOME/.local/state}/omarchy/plugin-backups"

command -v omarchy >/dev/null || {
  echo "Omarchy is required to install this panel." >&2
  exit 1
}

omarchy plugin validate "$source_dir"
if [[ -e "$target" ]]; then
  mkdir -p "$backup_root"
  backup="$backup_root/lordfirehawk.model-usage.$(date +%Y%m%d%H%M%S)"
  mv "$target" "$backup"
  echo "Backed up the existing plugin to $backup"
fi

mkdir -p "$target"
cp -a "$source_dir/." "$target/"
omarchy-shell shell rescanPlugins
sleep 1
if (($# > 0)); then
  omarchy plugin enable lordfirehawk.model-usage "$@"
else
  omarchy plugin enable lordfirehawk.model-usage
fi

echo "Installed Model Usage panel at $target"
echo "The dashboard must be available at http://127.0.0.1:3999."
