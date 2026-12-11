import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const fromRepo = (...parts) => import(pathToFileURL(path.join(REPO, ...parts)).href);

export async function journeyDepositWire({ userId, assetId, amount }) {
  const { formatAmount, parseAmount, recipes } = await fromRepo('packages', 'ledger-client', 'dist', 'index.js');
  const request = recipes.deposit({
    userId,
    assetId,
    amount: parseAmount(amount),
    rail: 'journey-test',
    railRef: `journey:${assetId}:${userId}`,
  });
  return {
    ...request,
    entries: request.entries.map((e) => ({ ...e, amount: typeof e.amount === 'bigint' ? formatAmount(e.amount) : e.amount })),
  };
}

export async function fundJourneyCustomer({ ledgerUrl, internalSecret, userId, assetId, amount, fetchImpl = fetch }) {
  const { serviceAuthHeadersForBody } = await fromRepo('packages', 'contracts', 'dist', 'index.js');
  const raw = JSON.stringify(await journeyDepositWire({ userId, assetId, amount }));
  const response = await fetchImpl(`${ledgerUrl}/trpc/post`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', internalSecret, raw) },
    body: raw,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`ledger /trpc/post ${response.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}
