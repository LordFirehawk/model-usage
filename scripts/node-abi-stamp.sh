#!/usr/bin/env bash
# Write/compare the Node ABI stamp used by better-sqlite3 under launchd.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
stamp_file="$root/data/.firehawk-node-abi"

usage() {
  cat <<'EOF'
Usage: scripts/node-abi-stamp.sh write <node-binary>
       scripts/node-abi-stamp.sh check <node-binary>
EOF
}

if [[ $# -lt 2 ]]; then
  usage
  exit 2
fi

cmd="$1"
node_bin="$2"

if [[ ! -x "$node_bin" ]]; then
  echo "node binary not executable: $node_bin" >&2
  exit 1
fi

abi="$("$node_bin" -p 'process.versions.modules')"
version="$("$node_bin" -p 'process.versions.node')"
line="node=${version} modules=${abi}"

case "$cmd" in
  write)
    mkdir -p "$(dirname "$stamp_file")"
    printf '%s\n' "$line" >"$stamp_file"
    echo "wrote $stamp_file ($line)"
    ;;
  check)
    if [[ ! -f "$stamp_file" ]]; then
      echo "missing ABI stamp: $stamp_file"
      exit 1
    fi
    current="$(tr -d '\n' <"$stamp_file")"
    if [[ "$current" != "$line" ]]; then
      echo "ABI mismatch: stamp='$current' current='$line' (re-run platforms/macos/install-service.sh)"
      exit 1
    fi
    echo "ABI ok: $line"
    ;;
  *)
    usage
    exit 2
    ;;
esac
