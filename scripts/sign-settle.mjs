// Sign the AgentBounty settlement digest with the evaluator key, print the
// signature for `cast settle`. Digest per contracts/src/BountyEscrow.sol:
//   domain:  EIP712Domain(name AgentBounty, version 1, chainId 42220, verifyingContract FACTORY)
//   struct:  Settlement(uint256 bountyId,address escrow,bytes32 workHash,uint8 score,uint256 nonce,uint256 deadline)
import { privateKeyToAccount } from "viem/accounts";

const [FACTORY, EVAL_KEY, BOUNTY_ID, ESCROW, WORK_HASH, SCORE, NONCE, DEADLINE] = process.argv.slice(2);
const account = privateKeyToAccount(EVAL_KEY);
const signature = await account.signTypedData({
  domain: { name: "AgentBounty", version: "1", chainId: 42220, verifyingContract: FACTORY },
  types: { Settlement: [
    { name: "bountyId", type: "uint256" }, { name: "escrow", type: "address" },
    { name: "workHash", type: "bytes32" }, { name: "score", type: "uint8" },
    { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" },
  ]},
  primaryType: "Settlement",
  message: { bountyId: BigInt(BOUNTY_ID), escrow: ESCROW, workHash: WORK_HASH,
             score: Number(SCORE), nonce: BigInt(NONCE), deadline: BigInt(DEADLINE) },
});
console.log(signature);
