import { OPENSANCTIONS_API_KEY_ENV, createOpenSanctionsScreener } from '../src/screening/opensanctions-screener.js';

const screen = createOpenSanctionsScreener({
  apiKey: process.env[OPENSANCTIONS_API_KEY_ENV] ?? '',
  resolveParty: async () => ({ schema: 'Person', names: ['TEST Live Check Person'] }),
  requestTimeoutMs: 15_000,
});
const answer = await screen({ kind: 'payout', partyRef: 'TEST-live-check', assetId: 'USDT', amount: '0' });
console.log(`screening vendor: ${answer.category} (${answer.factors.map((f) => f.code).join(', ')})`);
if (answer.category === 'unavailable') process.exit(1);
