// AgentBounty × Altana: a real bid, work submission and revocation from an
// Altana smart-agentic-wallet session key, on Celo mainnet.
//
// Stages (run in order):
//   node altana-demo.mjs setup    — create the admin wallet, quote the session grant
//   node altana-demo.mjs grant    — grant a scoped session to the AgentBounty agent key
//   node altana-demo.mjs bid      — session bids on the target escrow
//   node altana-demo.mjs submit   — session submits the work hash
//   node altana-demo.mjs revoke   — owner revokes the session
//
// The buyer's selectWinner and the evaluator-signed settle run outside this
// script (cast + viem), because they belong to other actors.
import * as fs from "node:fs";
import { createClient, CELO, signerFromPrivateKey, serializeSession, deserializeSession }
  from "@altananetwork/sdk";
import { keccak256, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const NOTES = "/Users/jys/Documents/celo/yo/.loops-notes";
const FACTORY = "0x112c17d6d57008595b7f4acafa2ebc3af2972ec4";
const USDC = "0xcebA9300f2b948710d2653dD7B07f33A8B32118C";
const ESCROW = process.env.ESCROW;           // target escrow (fresh bounty)
const BID_AMOUNT = 20000n;                   // 0.02 USDC, atomic
const ADMIN_FILE = `${NOTES}/altana-admin.json`;
const SESSION_FILE = `${NOTES}/altana-session.json`;

const stage = process.argv[2];
// Celo-only provisioning: the stock CELO config also provisions the wallet on
// the Ethereum L1 KeyStore, which doubles the registration cost. This wallet
// only ever acts on Celo.
const CELO_ONLY = { ...CELO, provisionAlso: [] };
const client = createClient({ chains: [CELO_ONLY] });
const AGENT_KEY = JSON.parse(fs.readFileSync(`${NOTES}/demo-mainnet-keys.json`, "utf8")).agent;

function loadAdmin() {
  const j = JSON.parse(fs.readFileSync(ADMIN_FILE, "utf8"));
  return signerFromPrivateKey(j.admin);
}
function save(file, obj) {
  fs.writeFileSync(file, JSON.stringify(obj, null, 1));
  fs.chmodSync(file, 0o600);
}

if (stage === "setup") {
  // Fresh owner key: the Altana wallet's admin EOA.
  const admin = "0x" + [...crypto.getRandomValues(new Uint8Array(32))]
    .map(b => b.toString(16).padStart(2, "0")).join("");
  save(ADMIN_FILE, { admin });
  const signer = signerFromPrivateKey(admin);
  const wallet = await client.createWallet({ signer });
  console.log("altana wallet (admin EOA):", wallet.address);
  const quote = await client.quoteGrantSession({
    wallet, signer,
    permissions: { calls: [{ to: ESCROW }], spend: [{ limit: 100000n, period: "day", token: USDC }] },
    expiry: Math.floor(Date.now() / 1000) + 2 * 60 * 60,
  });
  console.log("grant quote:", JSON.stringify(quote, (k, v) => typeof v === "bigint" ? v.toString() : v));
}

if (stage === "grant") {
  const signer = loadAdmin();
  const wallet = await client.createWallet({ signer });
  console.log("altana wallet:", wallet.address);
  const session = await client.grantSession({
    wallet, signer,
    sessionSigner: signerFromPrivateKey(AGENT_KEY),
    permissions: { calls: [{ to: ESCROW }], spend: [{ limit: 100000n, period: "day", token: USDC }] },
    expiry: Math.floor(Date.now() / 1000) + 2 * 60 * 60,
  });
  save(SESSION_FILE, { escrow: ESCROW, session: serializeSession(session) });
  console.log("session granted and registered in KeyStore");
}

const SESSION_SIGNER = signerFromPrivateKey(AGENT_KEY);

if (stage === "bid") {
  const { session: s } = JSON.parse(fs.readFileSync(SESSION_FILE, "utf8"));
  const session = deserializeSession(s, SESSION_SIGNER);
  const data = "0x" + keccak256(toHex("bid(uint256)")).slice(2, 8) +
    BID_AMOUNT.toString(16).padStart(64, "0");
  try {
    const r = await client.execute({ session, calls: [{ to: ESCROW, data, value: 0n }] });
    console.log("bid tx:", JSON.stringify(r, (k, v) => typeof v === "bigint" ? v.toString() : v));
  } catch (e) {
    console.log("bid FAILED, full error:");
    let cur = e, depth = 0;
    while (cur && depth < 6) {
      console.log(`--- level ${depth}:`, cur.constructor?.name);
      for (const k of ["code", "statement", "action", "detail", "relayMessage", "message", "shortMessage"]) {
        if (cur[k]) console.log(`    ${k}:`, String(cur[k]).slice(0, 400));
      }
      cur = cur.cause; depth++;
    }
    process.exitCode = 1;
  }
}

if (stage === "submit") {
  const { session: s } = JSON.parse(fs.readFileSync(SESSION_FILE, "utf8"));
  const session = deserializeSession(s, SESSION_SIGNER);
  const summary = fs.readFileSync(`${NOTES}/altana-evidence.txt`, "utf8");
  const workHash = keccak256(toHex(summary));
  console.log("work hash:", workHash);
  const data = "0x" + keccak256(toHex("submitWork(bytes32)")).slice(2, 8) +
    workHash.slice(2);
  const r = await client.execute({ session, calls: [{ to: ESCROW, data, value: 0n }] });
  console.log("submit tx:", JSON.stringify(r, (k, v) => typeof v === "bigint" ? v.toString() : v));
}

if (stage === "bid-admin") {
  const signer = loadAdmin();
  const wallet = await client.createWallet({ signer });
  const data = "0x" + keccak256(toHex("bid(uint256)")).slice(2, 8) +
    BID_AMOUNT.toString(16).padStart(64, "0");
  try {
    const r = await client.execute({ wallet, signer, calls: [{ to: ESCROW, data, value: 0n }] });
    console.log("bid tx (admin):", JSON.stringify(r, (k, v) => typeof v === "bigint" ? v.toString() : v));
  } catch (e) {
    console.log("bid-admin FAILED:");
    let cur = e, depth = 0;
    while (cur && depth < 6) {
      console.log(`--- level ${depth}:`, cur.constructor?.name);
      for (const k of ["code", "statement", "action", "detail", "relayMessage", "message"]) {
        if (cur[k]) console.log(`    ${k}:`, String(cur[k]).slice(0, 300));
      }
      cur = cur.cause; depth++;
    }
    process.exitCode = 1;
  }
}

if (stage === "submit-admin") {
  const signer = loadAdmin();
  const wallet = await client.createWallet({ signer });
  const summary = fs.readFileSync(`${NOTES}/altana-evidence.txt`, "utf8");
  const workHash = keccak256(toHex(summary));
  console.log("work hash:", workHash);
  const data = "0x" + keccak256(toHex("submitWork(bytes32)")).slice(2, 8) +
    workHash.slice(2);
  try {
    const r = await client.execute({ wallet, signer, calls: [{ to: ESCROW, data, value: 0n }] });
    console.log("submit tx (admin):", JSON.stringify(r, (k, v) => typeof v === "bigint" ? v.toString() : v));
  } catch (e) {
    console.log("submit-admin FAILED:", String(e).slice(0, 300));
    process.exitCode = 1;
  }
}

if (stage === "revoke") {
  const { session: s } = JSON.parse(fs.readFileSync(SESSION_FILE, "utf8"));
  const signer = loadAdmin();
  const wallet = await client.createWallet({ signer });
  const session = deserializeSession(s, SESSION_SIGNER);
  const r = await client.revokeSession({ wallet, signer, session });
  console.log("revoke tx:", JSON.stringify(r, (k, v) => typeof v === "bigint" ? v.toString() : v));
}

if (stage === "wallet") {
  const signer = loadAdmin();
  const wallet = await client.createWallet({ signer });
  console.log(wallet.address);
}
