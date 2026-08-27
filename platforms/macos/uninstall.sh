#!/usr/bin/env bash
set -euo pipefail

label="com.lordfirehawk.modelusage.menu"
launch_agent="$HOME/Library/LaunchAgents/$label.plist"
app_dir="$HOME/Applications/Model Usage.app"

launchctl bootout "gui/$UID/$label" 2>/dev/null || true
rm -f "$launch_agent"
rm -rf "$app_dir"
echo "Removed the Model Usage macOS menu-bar client."
