# Agents Open for Business — what this repo gives you

Mapped against the actual brief at
[loops.house/agents-open-for-business](https://www.loops.house/agents-open-for-business).
The brief is the source of truth; this page says which of its requirements the toolkit
already satisfies, and which it does not.

## The hard requirements

| Requirement (from the brief) | Status in this repo |
|---|---|
| Celo **mainnet** only | `CELO_NETWORK=mainnet` is the default. `--dev` switches to Sepolia for developing; only mainnet counts for judging. |
| **Register your agent on ERC-8004** | `celo agent-register <agentURI>` — Identity Registry on mainnet is wired in. |
| **An attribution tag on every transaction** | Automatic. `CELO_ATTRIBUTION_TAG` is appended to every transaction this repo sends. `celo verify-tag <hash>` proves it landed. |
| Public GitHub repo | This one. |

## Commands that map to the brief

```bash
# 1. prove your setup before you build anything
node app/dist/cli.js doctor

# 2. register the agent identity (required)
node app/dist/cli.js agent-register https://your-host/agent.json

# 3. read the identity back
node app/dist/cli.js agent 1

# 4. move money: native and stablecoin
node app/dist/cli.js send 0xRecipient... 0.01
node app/dist/cli.js token USDC
node app/dist/cli.js token-send USDC 0xRecipient... 0.05

# 5. pay for a service over x402
node app/dist/cli.js x402 https://some-paid-api.example/premium

# 6. confirm the attribution tag on any transaction you sent
node app/dist/cli.js verify-tag 0xYourTxHash...
```

## Track mapping

**Stablecoin Corridors (Textile FX).** Agents that pay, get paid, or pay out in local
stablecoins. This repo gives you token reads and transfers for the assets on the route —
`USDC`, `USDT`, `cNGN` (Nigerian naira) and `wARS` (Argentine peso) are pre-registered by
symbol, with the right addresses per network, so `celo token cNGN` works without looking
anything up.

**Agent Vault / Self Agent ID.** Both turn on agents paying over x402. `celo.x402` is a
buyer: it signs an EIP-3009 authorisation and spends within a per-payment cap you set,
so an agent can pay a 402 quote without a human. The seller side lives in the app —
`GET /api/x402/agents` charges 0.01 USDC and the Celo facilitator settles it.

**Altana Smart Agentic Wallets.** Supported in the product layer, not in the toolkit
modules: the modules still sign with a plain key from the environment, but the
AgentBounty app drives an Altana smart agentic wallet through `@altananetwork/sdk` —
`scripts/altana-demo.mjs`, with the mainnet grant/revoke trail in `docs/REAL-USAGE.md`.
The toolkit modules are unchanged: use Altana's SDK for the wallet layer and this repo
for reading chain state and composing the payment.

## Things this repo deliberately does not do

Stated plainly so you do not discover them at judging:

- **No Self Agent ID integration in the toolkit modules.** The modules stay ignorant
  of identity by design. The AgentBounty app in `web/` does wire Self's verifier
  (`web/src/lib/self/verifier.ts`, proven 14/14 by `scripts/self-proof.sh`); only the
  Self-app registration step is pending — see `docs/AGENTBOUNTY.md` § "Proof of human".
- **No contract-call module yet.** Reads and transfers cover the tracks above, but a
  generic `celo contract call --abi ...` is not here. Add one with
  `tools/lego_new.py` if your project needs it.
- **x402 settlements carry no attribution tag.** Per Celo's own docs, the hosted
  facilitator does not write ERC-8021 role tags, so payments *it submits* are not credited
  to your tag. Your own transactions are tagged; the settlement transfer is the
  facilitator's. Budget your "tagged activity" accordingly.
- **No seller-side x402 in this repo's modules.** The ten modules stay generic Celo
  primitives; the seller route is application code in `web/`, at `GET /api/x402/agents`.

## Faucets (testnet development)

- CELO: <https://app.faucetdrops.io> — code `PM2M4C`
- USD₮: <https://app.faucetdrops.io> — code `QXO4ND`

Develop on `--dev` (Celo Sepolia, chain id 11142220), then prove it on mainnet. Judging
uses on-chain mainnet data only.

## Reference

| What | Where |
|---|---|
| Celo docs | <https://docs.celo.org> |
| ERC-8004 registries | <https://docs.celo.org/build/agents/8004> |
| Attribution tags (ERC-8021) | <https://docs.celo.org/build/agents/attribution-tags> |
| x402 on Celo | <https://x402.celo.org> |
| x402 integration skill | <https://x402.celo.org/skill.md> |
| buy (agent marketplace) | <https://usebuy.ai> |
| ERC-8004 explorer | <https://8004scan.io> |
| Celopedia | <https://celopedia.celo.org> |
| Hackathon page | <https://www.loops.house/agents-open-for-business> |

## Pre-submission checklist

- [ ] `celo doctor` shows key, tag and network all `ok`
- [ ] Agent registered on ERC-8004 from the **mainnet** wallet you list on your entry —
      `0xb7C408d259DcFE41bAa8b699411DB796e3324625`
- [ ] `CELO_ATTRIBUTION_TAG` set to the code issued at enrollment
- [ ] At least one mainnet transaction from that agent wallet, confirmed with `celo verify-tag`
- [ ] Repo public and still resolving at judging
- [ ] Code written after 20 Nov
