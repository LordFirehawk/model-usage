#!/usr/bin/env bash
set -euo pipefail

label="com.lordfirehawk.modelusage.server"
launch_agent="$HOME/Library/LaunchAgents/$label.plist"

launchctl bootout "gui/$UID/$label" 2>/dev/null || true
rm -f "$launch_agent"
echo "Removed Model Usage server LaunchAgent ($label). App data and logs were kept."
