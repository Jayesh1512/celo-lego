#!/usr/bin/env bash
# Wait for the user's 6 CELO to land on the funder, then consolidate CELO into
# the Altana wallet EOA so grantSession can pay the ~22.24 CELO registration.
set -uo pipefail
C=https://forno.celo.org
FUNDER_ADDR=0x1bBd102f47a02c3604C433B999Ef867A89b7899F
WALLET=0xe32403fBb031ef078BAb19E3a176D2B2c93165a7
FKEY=$(python3 -c "print(open('/Users/jys/Documents/celo/yo/.loops-notes/funder-key.txt').read().strip().splitlines()[0])")
DKEY=$(python3 -c "import json; print(json.load(open('/Users/jys/Documents/celo/yo/.loops-notes/mainnet-wallet.json'))['key'])")

echo "waiting for the top-up on $FUNDER_ADDR ..."
landed=0
for i in $(seq 1 120); do
  BAL=$(cast balance "$FUNDER_ADDR" --rpc-url "$C" --ether | awk '{printf "%.3f", $1}')
  if python3 -c "exit(0 if float('$BAL') >= 5.9 else 1)"; then
    echo "landed: ${BAL} CELO at $(date -u +%H:%M:%S) UTC"
    landed=1
    break
  fi
  sleep 15
done
[ "$landed" = 1 ] || { echo "top-up never landed (still $BAL)"; exit 1; }

# move everything but gas out of the funder
N=$(cast nonce "$FUNDER_ADDR" --rpc-url "$C")
AMT_WEI=$(cast balance "$FUNDER_ADDR" --rpc-url "$C" | awk '{printf "%d", $1 - 600000000000000000}')
if [ "$AMT_WEI" -gt 0 ]; then
  cast send "$WALLET" --value "${AMT_WEI}wei" --private-key "$FKEY" --rpc-url "$C" --nonce "$N" --gas-price 205000000000 --json | jq -r '"funder -> wallet: " + .transactionHash'
fi

# move the deployer's CELO too (keep 0.26 for its own gas)
DBAL_WEI=$(cast balance 0xb7C408d259DcFE41bAa8b699411DB796e3324625 --rpc-url "$C" | awk '{printf "%d", $1}')
SEND_WEI=$(python3 -c "print(max(0, $DBAL_WEI - 260000000000000000))")
if [ "$SEND_WEI" -gt 0 ]; then
  N=$(cast nonce 0xb7C408d259DcFE41bAa8b699411DB796e3324625 --rpc-url "$C")
  cast send "$WALLET" --value "${SEND_WEI}wei" --private-key "$DKEY" --rpc-url "$C" --nonce "$N" --gas-price 205000000000 --json | jq -r '"deployer -> wallet: " + .transactionHash'
fi

cast balance "$WALLET" --rpc-url "$C" --ether | awk '{printf "altana wallet now: %.3f CELO\n", $1}'
