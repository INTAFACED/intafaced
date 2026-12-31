import { readFileSync } from 'node:fs';
import path from 'node:path';
import { localStackState, stackUrl } from './local-test-facts.mjs';

/** Read the partner's record on the test stack. Only this fixed loopback destination receives the signed request. */
export async function partnerRecord(route, account) {
  if (!['/accounts', '/balances', '/moves'].includes(route)) throw new Error('Unknown partner record');
  const { serviceAuthHeadersForBody } = await import('../../packages/contracts/dist/service-auth.js');
  const { internal } = JSON.parse(readFileSync(path.join(localStackState(), 'secrets.json'), 'utf8'));
  const body = JSON.stringify({ account });
  const res = await fetch(`${stackUrl('bank')}/test-partner${route}`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('local-test-stack', internal, body) },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 200) throw new Error(`Partner ${route} ${res.status}`);
  return res.json();
}
