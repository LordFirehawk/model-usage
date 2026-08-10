#!/usr/bin/env bash
# Antigravity status-line collector for Local AI Usage Dashboard.
# Reads JSON from stdin, forwards quota fields to the local ingest API,
# and prints a compact status line for Antigravity.
set -euo pipefail

INPUT="$(cat || true)"
PORT="${AI_USAGE_PORT:-3999}"
HOST="${AI_USAGE_HOST:-127.0.0.1}"

if [[ -n "$INPUT" ]]; then
  curl -sS -X POST "http://${HOST}:${PORT}/api/ingest/antigravity" \
    -H "Content-Type: application/json" \
    --data-binary "$INPUT" \
    >/dev/null 2>&1 || true
fi

if command -v jq >/dev/null 2>&1 && [[ -n "$INPUT" ]]; then
  MODEL="$(printf '%s' "$INPUT" | jq -r '.model.display_name // .model.id // "Antigravity"')"
  G5="$(printf '%s' "$INPUT" | jq -r '.quota["gemini-5h"].remaining_fraction // empty')"
  GW="$(printf '%s' "$INPUT" | jq -r '.quota["gemini-weekly"].remaining_fraction // empty')"
  PARTS=()
  if [[ -n "$G5" ]]; then
    PARTS+=("G5h: $(awk -v v="$G5" 'BEGIN{printf "%.0f", v*100}')%")
  fi
  if [[ -n "$GW" ]]; then
    PARTS+=("Gw: $(awk -v v="$GW" 'BEGIN{printf "%.0f", v*100}')%")
  fi
  if ((${#PARTS[@]} > 0)); then
    printf '%s | %s left\n' "$MODEL" "${PARTS[*]}"
  else
    printf '%s\n' "$MODEL"
  fi
else
  printf 'antigravity\n'
fi
