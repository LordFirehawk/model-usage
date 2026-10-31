#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$root/../.." && pwd)"
app_dir="$HOME/Applications/Model Usage.app"
contents="$app_dir/Contents"
launch_agent="$HOME/Library/LaunchAgents/com.lordfirehawk.modelusage.menu.plist"
with_service=1

for arg in "$@"; do
  case "$arg" in
    --no-service) with_service=0 ;;
    --with-service) with_service=1 ;;
    -h|--help)
      cat <<'EOF'
Usage: ./platforms/macos/install.sh [--with-service|--no-service]

Installs the Model Usage menu-bar app and, by default, the :3999 server LaunchAgent.
EOF
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

# Recent SwiftUI SDKs require macros that the standalone Command Line Tools
# do not ship. Prefer the full Xcode installation when no toolchain was chosen.
if [[ -z "${DEVELOPER_DIR:-}" && -d /Applications/Xcode.app/Contents/Developer ]]; then
  export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
fi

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
# bootout can return before launchd finishes removing the previous service.
for attempt in {1..20}; do
  if launch_error="$(launchctl bootstrap "gui/$UID" "$launch_agent" 2>&1)"; then
    break
  fi
  if [[ "$attempt" -eq 20 ]]; then
    echo "$launch_error" >&2
    exit 1
  fi
  sleep 0.25
done

echo "Installed $app_dir with local ad-hoc signing."

if [[ "$with_service" -eq 1 ]]; then
  "$root/install-service.sh"
else
  echo "Skipped server LaunchAgent (--no-service)."
  echo "Start the API with: cd $repo_root && pnpm start"
  echo "Or install it later with: $root/install-service.sh"
fi

if curl -fsS -m 2 "http://127.0.0.1:3999/api/health" >/dev/null 2>&1; then
  echo "Health OK: http://127.0.0.1:3999/api/health"
else
  echo "Menu bar installed. Server health not reachable yet on :3999."
fi
