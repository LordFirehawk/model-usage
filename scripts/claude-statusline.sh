#!/usr/bin/env bash
# Claude Code status-line collector for Local AI Usage Dashboard.
# Reads JSON from stdin, forwards rate-limit fields to the local ingest API,
# and prints a compact status line for Claude Code.
set -euo pipefail

INPUT="$(cat || true)"
PORT="${AI_USAGE_PORT:-3999}"
HOST="${AI_USAGE_HOST:-127.0.0.1}"

if [[ -n "$INPUT" ]]; then
  curl -sS -X POST "http://${HOST}:${PORT}/api/ingest/claude" \
    -H "Content-Type: application/json" \
    --data-binary "$INPUT" \
    >/dev/null 2>&1 || true
fi

if command -v jq >/dev/null 2>&1 && [[ -n "$INPUT" ]]; then
  MODEL="$(printf '%s' "$INPUT" | jq -r '.model.display_name // .model.id // "?"')"
  FIVE="$(printf '%s' "$INPUT" | jq -r '.rate_limits.five_hour.used_percentage // empty')"
  WEEK="$(printf '%s' "$INPUT" | jq -r '.rate_limits.seven_day.used_percentage // empty')"
  PARTS=()
  [[ -n "$FIVE" ]] && PARTS+=("5h: $(printf '%.0f' "$FIVE")%")
  [[ -n "$WEEK" ]] && PARTS+=("7d: $(printf '%.0f' "$WEEK")%")
  if ((${#PARTS[@]} > 0)); then
    printf '[%s] | %s\n' "$MODEL" "${PARTS[*]}"
  else
    printf '[%s]\n' "$MODEL"
  fi
else
  printf 'claude\n'
fi
