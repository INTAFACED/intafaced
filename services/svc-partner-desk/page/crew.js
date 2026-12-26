/**
 * Where the money isn't real, six people who aren't real either join a group and trade in it, so that one person alone sees what a leader of a
 * full group sees. Each has a wallet of their own and goes the way of every member, through the same calls: the service can't tell them apart
 * and treats them no differently. Their keys are gone once they are done, and outside practice nothing here runs.
 */
import { onPrice, orderFor } from './market.js';
import { allowKey } from './person.js';
import { api, settings } from './service.js';
import { addressOf, newKey, signMessage, signTyped } from './signing.js';

const CHAIN = 421614;
/** What each of them buys or sells, in dollars. The last one hasn't signed the fee yet, as in every real group. */
const PEOPLE = [
  { side: 'buy', coin: 'BTC', usd: '41000' },
  { side: 'sell', coin: 'ETH', usd: '18500' },
  { side: 'buy', coin: 'SOL', usd: '9200' },
  { side: 'buy', coin: 'BTC', usd: '26000' },
  { side: 'sell', coin: 'HYPE', usd: '7600' },
  null,
];
export const CREW = PEOPLE.length;

/** The order for this wish at the price of now. */
async function orderNow(wish) {
  const stop = onPrice(() => {});
  try {
    for (let tries = 0; tries < 100; tries++) {
      const order = orderFor(wish);
      if (order !== null) return order;
      await new Promise((ok) => setTimeout(ok, 200));
    }
  } finally {
    stop();
  }
  throw new Error('The prices didn’t come. Try again in a moment.');
}

async function one(group, inviteCode, wish) {
  const key = newKey(),
    address = addressOf(key);
  const { nonce, message } = await api('POST', '/v1/session/challenge', { address }, {}, null);
  const { token } = await api('POST', '/v1/session', { nonce, signature: signMessage(key, message) }, {}, null);
  const as = (method, path, body, headers = {}) => api(method, path, body, headers, token);
  try {
    const { approval } = await as('POST', `/v1/desks/${group.deskId}/members`, {
      inviteCode,
      splitVersion: group.splitVersion,
      walletChainId: CHAIN,
    });
    if (wish === null) return;
    await as('POST', `/v1/desks/${group.deskId}/members/me/approval`, {
      approvalId: approval.approvalId,
      signature: signTyped(key, approval.typedData),
      attempt: approval.attempt ?? 0,
    });
    const agent = await allowKey(CHAIN, Number(approval.typedData.message.nonce) + 1, async (typedData) => signTyped(key, typedData));
    // Sent once and never again: if its answer gets lost, the service finds out what became of it, and nobody orders for this one again.
    const { order, typedData, attempt } = await as('POST', '/v1/orders/prepare', await orderNow(wish), {
      'idempotency-key': `order:${address}:${Date.now()}`,
    });
    await as('POST', `/v1/orders/${order.id}/submit`, { signature: signTyped(agent, typedData), attempt: attempt ?? 0 });
  } finally {
    await as('POST', '/v1/session/end', {}).catch(() => undefined);
  }
}

/** Lets them in one after the other. `say` hears how many are through. Whoever is in stays, also when the next one can't get in. */
export async function bringIn(inviteCode, say) {
  if (!(await settings()).practice) throw new Error('Only where the money isn’t real.');
  const group = await api('GET', `/v1/invites/${encodeURIComponent(inviteCode)}`);
  for (const [n, wish] of PEOPLE.entries()) {
    say(n);
    await one(group, inviteCode, wish);
  }
}
