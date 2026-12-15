#!/usr/bin/env bash
# Build Model Usage and install the login LaunchAgent for the :3999 server.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
label="com.lordfirehawk.modelusage.server"
launch_agent="$HOME/Library/LaunchAgents/$label.plist"
log_dir="$HOME/Library/Logs/Firehawk"
stamp_script="$root/scripts/node-abi-stamp.sh"
serve_script="$root/scripts/serve.sh"

mkdir -p "$HOME/Library/LaunchAgents" "$log_dir"
chmod +x "$serve_script" "$stamp_script" "$root/scripts/serve.sh"

resolve_node() {
  local nvm_dir="${NVM_DIR:-$HOME/.nvm}"
  if [[ -s "$nvm_dir/nvm.sh" ]]; then
    # shellcheck disable=SC1090
    . "$nvm_dir/nvm.sh"
    nvm install "$(tr -d '[:space:]' <"$root/.nvmrc")" >/dev/null
    nvm which "$(tr -d '[:space:]' <"$root/.nvmrc")"
    return 0
  fi

  local wanted candidate
  wanted="$(tr -d '[:space:]' <"$root/.nvmrc")"
  candidate="$(ls -1d "$nvm_dir/versions/node/v${wanted}".*/bin/node 2>/dev/null | sort -V | tail -1 || true)"
  if [[ -n "$candidate" && -x "$candidate" ]]; then
    printf '%s\n' "$candidate"
    return 0
  fi

  echo "Node $wanted not found via nvm. Install nvm and run: nvm install $wanted" >&2
  exit 1
}

node_bin="$(resolve_node)"
node_dir="$(dirname "$node_bin")"
export PATH="$node_dir:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"

echo "==> Using $node_bin ($("$node_bin" -v), modules=$("$node_bin" -p 'process.versions.modules'))"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "pnpm not found on PATH. Install pnpm 11+ for Node 22." >&2
  exit 1
fi

cd "$root"
echo "==> pnpm install --frozen-lockfile"
pnpm install --frozen-lockfile

echo "==> rebuild better-sqlite3 for this Node"
pnpm rebuild better-sqlite3 || npm rebuild better-sqlite3 --foreground-scripts

"$stamp_script" write "$node_bin"

echo "==> pnpm build"
pnpm build

cat >"$launch_agent" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$serve_script</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>FIREHAWK_NODE_BIN</key><string>$node_bin</string>
    <key>FIREHAWK_LOG_DIR</key><string>$log_dir</string>
    <key>HOME</key><string>$HOME</string>
    <key>PATH</key><string>$node_dir:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>WorkingDirectory</key><string>$root</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key><false/>
  </dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>$log_dir/model-usage-server.log</string>
  <key>StandardErrorPath</key><string>$log_dir/model-usage-server.log</string>
</dict></plist>
PLIST

launchctl bootout "gui/$UID/$label" 2>/dev/null || true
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
launchctl kickstart -k "gui/$UID/$label" 2>/dev/null || true

echo "==> Waiting for http://127.0.0.1:3999/api/health"
ok=0
for _ in $(seq 1 40); do
  if curl -fsS -m 2 "http://127.0.0.1:3999/api/health" >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 0.5
done

if [[ "$ok" -eq 1 ]]; then
  curl -fsS -m 2 "http://127.0.0.1:3999/api/health" || true
  echo
  echo "Installed LaunchAgent $label"
else
  echo "LaunchAgent installed but health check did not pass yet. Check $log_dir/model-usage-server.log" >&2
  exit 1
fi
