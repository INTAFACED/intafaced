// The founders' status page on the local stack (SP-status-01), as an operator sets it through Edge: the components and
// owner values, and readings entered by hand for a component.

import { createHash } from 'node:crypto';
import { statusChallengeMet, statusChallengeText } from '@intafaced/contracts/status-subscriptions';
import { utcDay } from './clock.mjs';

let gates;
let ctx;
let pair;

async function founders() {
  gates ??= await import('../../../../tooling/scripts/local-test-gates.mjs');
  ctx ??= await gates.makeContext({ log: () => {} });
  pair ??= await gates.approverSessions(ctx);
  return { ctx, pair };
}

const data = (res, what) => {
  const row = res.json?.result?.data;
  if (!row) throw new Error(`${what} refused (${res.status}): ${res.text.slice(0, 300)}`);
  return row;
};

/** What the founders have set: components, the three owner values and the revision. */
export async function statusDefinition() {
  const { ctx, pair } = await founders();
  return data(await ctx.edge.query('notify', 'statusPage.definition', undefined, await pair.a.tradeOpsToken()), 'statusPage.definition');
}

/** The page a visitor reads, as svc-notify answers it: components with their state and basis, and incidents. */
export async function statusRead() {
  const { ctx } = await founders();
  return data(await ctx.edge.query('notify', 'statusPage.read'), 'statusPage.read');
}

/** Change the definition from the revision it reads now. Fields left out stay as they are. */
export async function configureStatusPage(fields, reason = 'TEST journey J-support-public-07') {
  const { ctx, pair } = await founders();
  const { revision } = await statusDefinition();
  const res = await ctx.edge.mutate(
    'notify',
    'statusPage.configure',
    { ...fields, expectedRevision: revision, reason },
    await pair.a.tradeOpsToken(),
  );
  return data(res, 'statusPage.configure');
}

/**
 * The uptime strip's cell for the UTC day a reading was observed on. svc-notify buckets readings by UTC day
 * (status-page/page.ts uptimeOf), so a reading taken just before midnight lands on the day before the page's last cell.
 */
export function uptimeCell(observedAt) {
  return `li[title^="${utcDay(observedAt)}:"]`;
}

/**
 * A nonce whose proof of work does not hold for `token` at `bits`, checked with the service's own rule. A fixed nonce
 * meets a random token's challenge once in 2^bits tries, so a refusal step that sends one is refused only by luck.
 */
export function failingNonce(token, bits) {
  for (let i = 0; ; i += 1) {
    // Lowercase letters and digits only, as the subscribe input allows, so the refusal is the proof of work's.
    const nonce = `refused${i.toString(36)}`;
    if (!statusChallengeMet(createHash('sha256').update(statusChallengeText(token, nonce)).digest(), bits)) return nonce;
  }
}
