#!/usr/bin/env bash
# Production local server for Model Usage (login LaunchAgent / firehawk suite).
# Never builds, never installs. Exits 0 when there is nothing safe to start.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

log_dir="${FIREHAWK_LOG_DIR:-$HOME/Library/Logs/Firehawk}"
mkdir -p "$log_dir"
log_file="$log_dir/model-usage-server.log"

log() {
  printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$*" | tee -a "$log_file" >&2
}

# Keep login logs from growing forever.
if [[ -f "$log_file" ]]; then
  size="$(wc -c <"$log_file" | tr -d ' ')"
  if (( size > 5242880 )); then
    : >"$log_file"
  fi
fi

resolve_node_bin() {
  if [[ -n "${FIREHAWK_NODE_BIN:-}" && -x "${FIREHAWK_NODE_BIN}" ]]; then
    printf '%s\n' "$(dirname "$FIREHAWK_NODE_BIN")"
    return 0
  fi

  local nvm_dir="${NVM_DIR:-$HOME/.nvm}"
  local wanted
  wanted="$(tr -d '[:space:]' <"$root/.nvmrc" 2>/dev/null || echo 22)"
  local candidate
  candidate="$(ls -1d "$nvm_dir/versions/node/v${wanted}".*/bin 2>/dev/null | sort -V | tail -1 || true)"
  if [[ -n "$candidate" && -x "$candidate/node" ]]; then
    printf '%s\n' "$candidate"
    return 0
  fi

  if [[ -x /opt/homebrew/bin/node ]]; then
    local major
    major="$(/opt/homebrew/bin/node -p "process.versions.node.split('.')[0]" 2>/dev/null || true)"
    if [[ "$major" == "$wanted" ]]; then
      printf '%s\n' /opt/homebrew/bin
      return 0
    fi
  fi

  return 1
}

if ! node_bin="$(resolve_node_bin)"; then
  log "error: Node $(tr -d '[:space:]' <"$root/.nvmrc" 2>/dev/null || echo 22) not found; run platforms/macos/install-service.sh"
  exit 0
fi

export PATH="$node_bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

if [[ ! -f "$root/.next/BUILD_ID" ]]; then
  log "error: missing .next/BUILD_ID; run platforms/macos/install-service.sh (or pnpm build)"
  exit 0
fi

if lsof -nP -iTCP:3999 -sTCP:LISTEN >/dev/null 2>&1; then
  log "info: port 3999 already in use (dev server?); not starting"
  exit 0
fi

log "starting Model Usage with $($node_bin/node -v) abi=$($node_bin/node -p 'process.versions.modules')"
exec "$node_bin/node" "$root/node_modules/next/dist/bin/next" start --hostname 127.0.0.1 --port 3999
