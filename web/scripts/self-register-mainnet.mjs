// Mainnet Self Agent ID registration. Opens a session, prints the deep link and QR,
// then waits. A human with a real passport scans it in the Self app; the session
// completes on its own and the agent id + key land in .loops-notes/self-agent.json.
import { requestRegistration } from '@selfxyz/agent-sdk';
import * as fs from 'node:fs';

const OUT = '/Users/jys/Documents/celo/yo/.loops-notes/self-agent.json';

const session = await requestRegistration({ mode: 'wallet-free', network: 'mainnet',
  disclosures: { minimumAge: 18, ofac: true } });

console.log('AGENT ADDRESS', session.agentAddress);
console.log('DEEP LINK    ', session.deepLink);
console.log('QR PNG       ', session.scanUrl);
console.log('STAGE        ', session.stage);
fs.writeFileSync(OUT + '.pending', JSON.stringify({
  deepLink: session.deepLink, scanUrl: session.scanUrl, agentAddress: session.agentAddress,
  stage: session.stage, startedAt: new Date().toISOString() }, null, 2));

const { agentId } = await session.waitForCompletion();
const privateKey = await session.exportKey();
fs.writeFileSync(OUT, JSON.stringify({ agentId, agentAddress: session.agentAddress, privateKey,
  network: 'mainnet', registeredAt: new Date().toISOString() }, null, 2));
console.log('REGISTERED agentId', agentId);
process.exit(0);