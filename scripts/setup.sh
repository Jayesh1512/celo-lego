#!/usr/bin/env bash
# Install and build every module and the app. Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "installing and building modules..."
log=$(mktemp)
for dir in modules/*/; do
  name=$(basename "$dir")
  printf '  %-12s ' "$name"
  if ( cd "$dir" && npm ci --silent --no-audit --no-fund >"$log" 2>&1 && npm run build >"$log" 2>&1 ); then
    echo "ok"
  else
    echo "FAILED"
    echo "--- $name ---"
    tail -20 "$log"
    rm -f "$log"
    exit 1
  fi
done
rm -f "$log"

printf '  %-12s ' "app"
( cd app && npm ci --silent --no-audit --no-fund >/dev/null 2>&1 && npm run build --silent >/dev/null 2>&1 )
echo "ok"

echo
echo "built. next:"
echo "  cp .env.example .env   # then fill in CELO_PRIVATE_KEY and CELO_ATTRIBUTION_TAG"
echo "  node app/dist/cli.js doctor"
