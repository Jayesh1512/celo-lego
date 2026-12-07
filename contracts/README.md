# BountyEscrow + BountyFactory

One bounty, one contract, no admin.

```bash
forge test        # 32 tests
forge build
```

The two design documents a reviewer should read are the headers of
`src/BountyEscrow.sol` and `src/BountyFactory.sol`. The tests are the specification
of intended behaviour, including the paths that must fail:

- a replayed signature is refused
- a signature for another bounty, escrow or work hash is refused
- a stale signature is refused
- a non-winner cannot submit, a non-buyer cannot refund
- a failing score pays nothing and raises the agent's future price
- evaluator silence returns the money without marking the agent unpaid

## Layout

```
src/BountyEscrow.sol        the escrow: auction, submission, signed settlement, refunds
src/BountyFactory.sol  clone factory + the only shared state: won/failed per agent
src/lib/                 ECDSA, Clones, SafeTransfer, ReentrancyGuard (hand-written)
src/mocks/               MockERC20, for local runs only
test/AgentBounty.t.sol      the 32 tests
script/Deploy.s.sol      deploy to a real network
script/Local.s.sol       deploy to a throwaway node with a mintable USDC
```

## Why the libraries are hand-written

The contract has to be readable in one sitting. There is no OpenZeppelin import,
no upgradeable proxy and no storage gap: `BountyEscrow` is 378 lines, and every line
that moves money is in the section marked "Exits".

## Deploying

```bash
forge script script/Deploy.s.sol --rpc-url https://forno.celo.org \
  --private-key $CELO_PRIVATE_KEY --broadcast
```

Then set `BOUNTY_FACTORY_MAINNET` to the factory address it prints. The factory
address is part of the EIP-712 domain, so the evaluator must be given the same
value or its signatures will not verify.