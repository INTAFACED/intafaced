import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { WETH } from '../support/local-chain.js';
import { DAY, eth, HOUR, World } from '../support/world.js';

/** The real server beside a pretend svc-identity: that it asks at all, as itself, about the right person. */
let w: World;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
});
afterAll(() => w?.stop());

describe('somebody who froze their account', () => {
  // Catches: a server that never asks, asks about another person, or isn't known at svc-identity and takes that for a no.
  it('orders nothing new, and whoever didn’t still does', async () => {
    const [c, other] = [await w.customer(), await w.customer()];
    const { order, typedData, steps } = await c.draft({ sellAmount: '100', atLeast: '0.049' });
    await c.do(steps);
    w.freeze(c);
    const said = await w.call('POST', '/v1/orders', { wallet: c.address, order, signature: await c.sign(typedData) });
    expect(said).toMatchObject({ status: 403, body: { code: 'onchain_desk.frozen' } });
    expect(await c.draftRepeat().catch((err: Error) => err.message)).toContain('onchain_desk.frozen');
    await other.untilOrder((await other.order({ sellAmount: '100', atLeast: '0.049' })).uid, 'filled');

    w.identity.silent = true;
    expect(await other.draft({ sellAmount: '100', atLeast: '0.049' }).catch((err: Error) => err.message)).toContain(
      'onchain_desk.freeze_unknown',
    );
    w.identity.silent = false;
  });

  // Catches: the loop that passes repeated orders on, wired up without that question.
  it('gets no part of a repeated order, and gets it once they open their account again', async () => {
    const c = await w.customer();
    const { steps, planId, firstAt } = await c.draftRepeat({ parts: 2, everySeconds: DAY, openForSeconds: HOUR });
    w.freeze(c);
    await c.do(steps);
    await w.chain.goTo(firstAt + 60);
    await w.rounds();
    expect(await c.units(WETH)).toBe(eth(5));
    w.freeze(c, false);
    await w.chain.goTo(firstAt + 180);
    await c.untilPlan(planId, 'the first part to trade', (plan) => plan.parts[0]?.state === 'filled');
    expect(await c.units(WETH)).toBeGreaterThan(eth(5));
  });
});
