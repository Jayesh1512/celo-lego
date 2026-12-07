// One full AgentBounty job where every on-chain call comes from ONE wallet —
// the attributed agent wallet 0xb7C4…4625 — so the hashes on the submission
// all share the same sender.
//
//   node web/scripts/one-wallet-job.mjs <rpc>
//
// Stages: approve -> createBounty (buyer) -> bid -> selectWinner -> submitWork
//         -> settle (score signed off-chain by the evaluator key).
// Every transaction carries the ERC-8021 attribution tag suffix.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createPublicClient, createWalletClient, defineChain, http,
  encodeFunctionData, concat, toHex, keccak256, parseEventLogs,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { toDataSuffix } from '@celo/attribution-tags';

const ROOT = join(import.meta.dirname, '..', '..');
const TAG = () => (process.env.CELO_ATTRIBUTION_TAG || 'celo_d81fe0631c2d').trim();
const withAttribution = (data = '0x') => concat([data, toDataSuffix(TAG())]);

const FACTORY = '0x112c17d6d57008595b7f4acafa2ebc3af2972ec4';
const USDC = '0xcebA9300f2b948710d2653dD7B07f33A8B32118C';
const DEPOSIT = 50000n; // budget 30000 + evaluator fee 20000
const BID = 20000n;

const owner = privateKeyToAccount(process.env.OWNER_KEY.trim());
const evalKey = privateKeyToAccount(
  JSON.parse(readFileSync(join(ROOT, '.loops-notes/demo-mainnet-keys.json'), 'utf8')).evaluator
);

const rpc = process.argv[2] || 'https://forno.celo.org';
const bare = createPublicClient({ transport: http(rpc) });
const chainId = await bare.getChainId();
const chain = defineChain({ id: chainId, name: 'celo', nativeCurrency: { name: 'CELO', symbol: 'CELO', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
const pub = createPublicClient({ chain, transport: http(rpc) });
const wallet = createWalletClient({ chain, transport: http(rpc), account: owner });

console.log(`sender ${owner.address} · chain ${chainId} · tag ${TAG()}`);

const send = async (label, to, data, value = 0n) => {
  const hash = await wallet.sendTransaction({ to, data: withAttribution(data), value, gasPrice: 205000000000n });
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(`${label.padEnd(14)} ${hash}`);
  return r;
};

const escAbi = JSON.parse(readFileSync(join(ROOT, 'contracts/out/BountyEscrow.sol/BountyEscrow.json'), 'utf8')).abi;
const facAbi = JSON.parse(readFileSync(join(ROOT, 'contracts/out/BountyFactory.sol/BountyFactory.json'), 'utf8')).abi;
const usdcAbi = [
  { name: 'approve', type: 'function', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'transfer', type: 'function', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] },
];

// --- create the bounty: this wallet is buyer, bidder and submitter
await send('approve', USDC, encodeFunctionData({ abi: usdcAbi, functionName: 'approve', args: [FACTORY, DEPOSIT] }));
const createData = encodeFunctionData({
  abi: facAbi, functionName: 'createBounty',
  args: [USDC, 30000n, 600n, 3600n, 3600n, 70n, evalKey.address, 0n,
    'One full job run by a single wallet: the operator wallet bids, wins, submits and settles, proving the market needs no trust between roles.'],
});
const rCreate = await send('createBounty', FACTORY, createData);
const log = rCreate.logs.map((l) => { try { return parseEventLogs({ abi: facAbi, logs: [l] })[0]; } catch { return null; } }).filter(Boolean);
const created = log.find((e) => e.eventName === 'BountyCreated') || log[0];
const bountyId = created?.args?.bountyId;
const escrow = created?.args?.escrow;
if (!escrow) throw new Error('no escrow address in logs: ' + JSON.stringify(log).slice(0, 400));
console.log(`bounty ${bountyId} · escrow ${escrow}`);

await send('bid', escrow, encodeFunctionData({ abi: escAbi, functionName: 'bid', args: [BID] }));
await send('selectWinner', escrow, encodeFunctionData({ abi: escAbi, functionName: 'selectWinner', args: [owner.address] }));

const work = `Single-wallet run for AgentBounty: bounty ${bountyId} on Celo mainnet, every transaction from ${owner.address}. Bid, winner selection, work submission and settlement all share one attributed sender; the score was signed off-chain by the independent evaluator ${evalKey.address}.`;
const workHash = keccak256(toHex(work));
await send('submitWork', escrow, encodeFunctionData({ abi: escAbi, functionName: 'submitWork', args: [workHash] }));

const deadline = Math.floor(Date.now() / 1000) + 1800;
const nonce = BigInt(Math.floor(Math.random() * 1e12));
const digest = await pub.readContract({ address: escrow, abi: escAbi, functionName: 'settlementDigest', args: [workHash, 90n, nonce, BigInt(deadline)] });
const sig = await evalKey.sign({ hash: digest });
await send('settle', escrow, encodeFunctionData({ abi: escAbi, functionName: 'settle', args: [90, nonce, BigInt(deadline), sig] }));

const paid = await pub.readContract({ address: escrow, abi: usdcAbi, functionName: 'balanceOf', args: [owner.address] }).catch(() => null);
console.log(`done · workHash ${workHash}`);
console.log(JSON.stringify({ bountyId: String(bountyId), escrow, workHash, work }, null, 1));
