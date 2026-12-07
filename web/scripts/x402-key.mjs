/**
 * Mints an x402 facilitator API key for the Celo facilitator.
 *
 * The dashboard at https://x402.celo.org does the same thing with a wallet extension:
 * ask for a nonce, sign a fixed message, post the signature. This does it with a key
 * so the key can be created on a server. Costs no gas and sends no transaction.
 *
 *   node scripts/x402-key.mjs <private-key-file>
 *
 * The file may hold raw hex or {"private_key": "..."} (a 0x prefix is optional).
 * The key is written to .loops-notes/x402-key.json and never printed.
 */
import { privateKeyToAccount } from 'viem/accounts';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://x402.celo.org';
const APP = 'x402.celo.org';

const file = process.argv[2];
if (!file) {
  console.error('usage: node scripts/x402-key.mjs <private-key-file>');
  process.exit(2);
}
const raw = fs.readFileSync(file, 'utf8').trim();
let key = raw;
try {
  const parsed = JSON.parse(raw);
  key = parsed.private_key ?? parsed.key ?? raw;
} catch {}
if (!/^(0x)?[0-9a-fA-F]{64}$/.test(key)) {
  console.error('the file holds no 32-byte hex private key');
  process.exit(2);
}
const account = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);

const nonceRes = await fetch(`${BASE}/api/keys/nonce`);
if (!nonceRes.ok) throw new Error(`nonce: HTTP ${nonceRes.status}`);
const { nonce } = await nonceRes.json();

const message = `${APP} wants you to create an x402 API key.

Address: ${account.address}
Nonce: ${nonce}

Signing this message proves you control this wallet. It costs no gas and sends no transaction.`;
const signature = await account.signMessage({ message });

const res = await fetch(`${BASE}/api/keys`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ address: account.address, nonce, signature }),
});
const body = await res.json();
if (!res.ok) {
  console.error(`keys: HTTP ${res.status} ${JSON.stringify(body)}`);
  process.exit(1);
}

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.loops-notes/x402-key.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({
  apiKey: body.apiKey,
  address: account.address,
  keyPrefix: String(body.apiKey).slice(0, 12),
  balances: body.balances,
  balanceMicro: body.balanceMicro,
  mainnetGrant: body.mainnetGrant,
  createdAt: new Date().toISOString(),
}, null, 2));
console.log(`key minted for ${account.address}`);
console.log(`prefix ${String(body.apiKey).slice(0, 12)}  balanceMicro ${body.balanceMicro}`);
console.log(`grant ${body.mainnetGrant ?? 'none'}`);
console.log(`saved to ${out}`);