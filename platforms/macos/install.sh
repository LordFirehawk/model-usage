#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
app_dir="$HOME/Applications/Model Usage.app"
contents="$app_dir/Contents"
launch_agent="$HOME/Library/LaunchAgents/com.lordfirehawk.modelusage.menu.plist"

command -v swift >/dev/null || {
  echo "Install Xcode Command Line Tools first: xcode-select --install" >&2
  exit 1
}

swift build --package-path "$root" -c release
bin_dir="$(swift build --package-path "$root" -c release --show-bin-path)"

rm -rf "$app_dir"
mkdir -p "$contents/MacOS" "$contents/Resources" "$HOME/Library/LaunchAgents"
cp "$bin_dir/ModelUsageMenu" "$contents/MacOS/ModelUsageMenu"
cp "$root/Info.plist" "$contents/Info.plist"
chmod +x "$contents/MacOS/ModelUsageMenu"
codesign --force --deep --sign - "$app_dir"

cat >"$launch_agent" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.lordfirehawk.modelusage.menu</string>
  <key>ProgramArguments</key><array><string>$contents/MacOS/ModelUsageMenu</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
</dict></plist>
PLIST

launchctl bootout "gui/$UID/com.lordfirehawk.modelusage.menu" 2>/dev/null || true
launchctl bootstrap "gui/$UID" "$launch_agent"

echo "Installed $app_dir with local ad-hoc signing."
echo "Model Usage must be running at http://127.0.0.1:3999."
