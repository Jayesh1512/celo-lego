#!/usr/bin/env bash
# Publish the app so a judge can click it.
#
#   scripts/deploy-demo.sh
#
# Runs against Celo Sepolia, with the factory and the mock USDC that scripts/sepolia.sh
# already deployed. It needs a Vercel login (`vercel whoami`) and the keys in .env and
# .loops-notes/sepolia-keys.json.
#
# The keys become environment variables on the server. That is fine for a testnet and
# not fine for mainnet: on mainnet each participant signs with its own wallet, and the
# server holds no key at all.
set -euo pipefail
cd "$(dirname "$0")/../web"
ROOT="$(cd .. && pwd)"
NOTES="$ROOT/.loops-notes"

if [[ ! -f "$NOTES/deploy-11142220.json" ]]; then
  echo "no Sepolia deploy found; run scripts/sepolia.sh first"
  exit 2
fi
command -v vercel >/dev/null || { echo "vercel CLI is not installed"; exit 2; }
vercel whoami >/dev/null 2>&1 || { echo "run 'vercel login' first"; exit 2; }

set -a
. "$ROOT/.env"
set +a
TOKEN="$(jq -r .token "$NOTES/deploy-11142220.json")"
FACTORY="$(jq -r .factory "$NOTES/deploy-11142220.json")"
AGENT_KEY="$(jq -r .agent "$NOTES/sepolia-keys.json")"
MAIN="$(cast wallet address --private-key "$CELO_PRIVATE_KEY")"

PROJECT="${VERCEL_PROJECT:-agentbounty}"
if [[ ! -f .vercel/project.json ]]; then
  vercel link --yes --project "$PROJECT" >/dev/null
fi

put() { # put <name> <value>
  printf '%s' "$2" | vercel env add "$1" production --force >/dev/null 2>&1 \
    && echo "  $1 set"
}

echo "setting the environment for production..."
put CELO_NETWORK testnet
put CELO_RPC_URL_TESTNET https://forno.celo-sepolia.celo-testnet.org
put BOUNTY_FACTORY_TESTNET "$FACTORY"
put BOUNTY_TOKEN "$TOKEN"
put BOUNTY_EVALUATOR "$MAIN"
put BUYER_PRIVATE_KEY "$CELO_PRIVATE_KEY"
put EVALUATOR_PRIVATE_KEY "$CELO_PRIVATE_KEY"
put AGENT_PRIVATE_KEY "$AGENT_KEY"
put CELO_ATTRIBUTION_TAG celo_d81fe0631c2d
put SELF_REQUIRE_VERIFIED_BIDS 0
put BOUNTY_DATA_DIR /tmp/agentbounty
put NEXT_TELEMETRY_DISABLED 1

echo "deploying..."
URL="$(vercel deploy --prod --yes 2>&1 | grep -Eo 'https://[a-z0-9-]+\.vercel\.app' | tail -1)"
if [[ -z "$URL" ]]; then
  echo "the deploy printed no URL; run 'vercel deploy --prod' by hand to see why"
  exit 1
fi

for _ in $(seq 1 60); do
  curl -sf "$URL/api/bounties" >/dev/null 2>&1 && break
  sleep 2
done

echo
echo "demo      $URL"
echo "agents    $URL/agents"
echo "factory   https://celo-sepolia.blockscout.com/address/$FACTORY"
echo
curl -sf "$URL/api/bounties" >/dev/null && echo "PASS: the demo answers the API" || echo "WARN: the app did not answer yet"