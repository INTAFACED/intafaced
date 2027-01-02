import type { LinkedWallets, Step, TypedData } from '@intafaced/onchain-desk-contract';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { COW, TOKENS } from '../../src/chain/network.js';
import { DAY, World, type Customer } from '../support/world.js';
import { USDC, WETH } from '../support/local-chain.js';

let w: World;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
});
afterAll(() => w?.stop());

const fresh = async (): Promise<Customer> => {
  const c = await w.customer();
  await w.sql`DELETE FROM wallet_owners WHERE wallet = ${c.address.toLowerCase()}`;
  return c;
};
const proofFor = (c: Customer, name: string) =>
  w.call<{ typedData: TypedData; at: number }>('POST', `/v1/wallets/${c.address}/proof`, undefined, name).then((r) => {
    expect(r).toMatchObject({ status: 200 });
    return r.body;
  });
const hand = (c: Customer, name: string, body: object) => w.call<LinkedWallets>('POST', `/v1/wallets/${c.address}/prove`, body, name);

describe('whose a wallet is', () => {
  // Catches: a wallet that becomes somebody's by its address alone, by a proof made for another account, or by one that was kept.
  it('only the key of the wallet says it, for one account, and the newest word counts', async () => {
    const c = await fresh();
    expect((await w.call('GET', `/v1/wallets/${c.address}`, undefined, 'anna')).body.error?.code).toBe('onchain_desk.wallet_not_yours');

    const { typedData, at } = await proofFor(c, 'anna');
    const signature = await c.sign(typedData);
    expect((await hand(c, 'ben', { at, signature })).body.error?.code).toBe('onchain_desk.signature_invalid');
    expect((await hand(c, 'anna', { at: at - 1, signature })).body.error?.code).toBe('onchain_desk.signature_invalid');
    const other = await fresh();
    expect((await hand(c, 'anna', { at, signature: await other.sign(typedData) })).body.error?.code).toBe('onchain_desk.signature_invalid');
    expect((await hand(c, 'anna', { at, signature: '0x' })).body.error?.code).toBe('onchain_desk.signature_invalid');

    expect((await hand(c, 'anna', { at, signature })).body.wallets.map((x) => x.wallet)).toEqual([c.address]);
    expect((await w.call('GET', `/v1/wallets/${c.address}`, undefined, 'anna')).status).toBe(200);
    expect((await w.call<LinkedWallets>('GET', '/v1/wallets', undefined, 'ben')).body.wallets).toEqual([]);

    // Its owner moves it to another account. The proof for the first one, sent again, does not bring it back.
    await w.until('the next second', async () => Math.floor(Date.now() / 1_000) > at, { mine: false });
    const moved = await proofFor(c, 'ben');
    expect((await hand(c, 'ben', { at: moved.at, signature: await c.sign(moved.typedData) })).status).toBe(200);
    expect((await hand(c, 'anna', { at, signature })).body.error?.code).toBe('onchain_desk.proof_expired');
    expect((await w.call('GET', `/v1/wallets/${c.address}`, undefined, 'anna')).status).toBe(403);
    expect((await hand(c, 'anna', { at: at - 3_600, signature })).body.error?.code).toBe('onchain_desk.proof_expired');
  });

  // Catches: a proof with a time that hasn't come. It would count as the newest, and its owner couldn't prove the wallet until then.
  it('takes no proof that is ahead of our clock', async () => {
    const c = await fresh();
    const { typedData, at } = await proofFor(c, 'anna');
    expect((await hand(c, 'anna', { at, signature: await c.sign(typedData) })).status).toBe(200);
    for (const ahead of [30, 55]) {
      const said = { ...typedData, message: { ...typedData.message, at: String(at + ahead) } };
      expect((await hand(c, 'anna', { at: at + ahead, signature: await c.sign(said) })).body.error?.code).toBe(
        'onchain_desk.proof_expired',
      );
    }
    const again = await proofFor(c, 'anna');
    expect((await hand(c, 'anna', { at: again.at, signature: await c.sign(again.typedData) })).status).toBe(200);
  });

  // Catches: a call that forgets to ask whose the wallet or the order is, or that answers a stranger in another way than for nothing at all.
  it('nobody else sees or touches anything of a wallet, and learns nothing from asking', async () => {
    const c = await w.customer();
    w.cow.solving = false;
    const order = await c.order({ sellAmount: '100', atLeast: '0.049', validForSeconds: DAY });
    const stop = await c.stop();
    await c.untilPlan(stop.planId, 'the stop', (p) => p.canStop);
    const draft = await c.draft({ sellAmount: '10', atLeast: '0.0049' });
    const signature = await c.sign(draft.typedData);
    const pair = { sellToken: USDC.address, buyToken: WETH.address };
    const asks = (wallet: string, uid: string): ['GET' | 'POST', string, object?][] => [
      ['GET', `/v1/wallets/${wallet}`],
      ['GET', `/v1/wallets/${wallet}/trades`],
      ['POST', `/v1/wallets/${wallet}/approval`, { to: 'nothing' }],
      ['POST', `/v1/wallets/${wallet}/withdrawal`, {}],
      ['POST', '/v1/quotes', { wallet, ...pair, sellAmount: '1', slippageBps: 50 }],
      ['POST', '/v1/orders/draft', { wallet, ...pair, sellAmount: '1', atLeast: '0.0004', validForSeconds: 600 }],
      ['POST', '/v1/orders', { wallet, order: draft.order, signature }],
      ['GET', `/v1/orders/${uid}`],
      ['POST', `/v1/orders/${uid}/cancellation`],
      ['POST', `/v1/orders/${uid}/cancel`, { signature }],
      [
        'POST',
        '/v1/plans/repeat',
        {
          wallet,
          ...pair,
          sellPerPart: '1',
          parts: 2,
          everySeconds: DAY,
          openForSeconds: 3_600,
          toleranceBps: 100,
          firstAt: null,
          leastPerPart: null,
        },
      ],
      [
        'POST',
        '/v1/plans/stop',
        {
          wallet,
          sellToken: WETH.address,
          buyToken: USDC.address,
          sellAmount: '1',
          trigger: '1800',
          slippageBps: 300,
          validForSeconds: DAY,
        },
      ],
      ['POST', `/v1/plans/${stop.planId}/stop`, { wallet }],
    ];
    const nobodys = await fresh();
    const [real, none] = [asks(c.address, order.uid), asks(nobodys.address, `0x${'ab'.repeat(56)}`)];
    for (const [i, [method, path, body]] of real.entries()) {
      const theirs = await w.call(method, path, body, 'mallory');
      expect([403, 404], `${method} ${path}`).toContain(theirs.status);
      const [m, p, b] = none[i]!;
      expect(theirs, `${method} ${path} answers as if there were nothing`).toEqual(await w.call(m, p, b, 'mallory'));
    }
    // Nobody signed in gets nothing at all.
    for (const [method, path] of [...real, ['GET', '/v1/desk'] as const, ['GET', '/v1/wallets'] as const]) {
      const answer = await fetch(`${w.server.url}${path}`, { method, headers: { 'x-intafaced-principal': 'anna' } });
      expect(answer.status, `${method} ${path}`).toBe(401);
    }
    expect((await w.ok('GET', `/v1/orders/${order.uid}`)).state).toBe('open');
    w.cow.solving = true;
  });
});

describe('what CoW may take', () => {
  const allowed = async (c: Customer) => {
    const account = await c.orderAccount();
    const { chain } = await import('../../src/chain/chain.js').then(({ Chain }) => ({ chain: new Chain(w.chain.url, 1_000) }));
    return Object.fromEntries(
      await Promise.all(
        TOKENS.flatMap((t) => [
          chain
            .allowance(t.address, { owner: c.address, spender: COW.vaultRelayer.address })
            .then((n) => [`${t.symbol} orders`, n] as const),
          chain.allowance(t.address, { owner: c.address, spender: COW.poller.address }).then((n) => [`${t.symbol} plans`, n] as const),
          chain
            .allowance(t.address, { owner: account, spender: COW.vaultRelayer.address })
            .then((n) => [`${t.symbol} account`, n] as const),
        ]),
      ),
    ) as Record<string, bigint>;
  };
  const approve = async (c: Customer, to: 'needed' | 'nothing') =>
    c.do((await w.ok<{ steps: Step[] }>('POST', `/v1/wallets/${c.address}/approval`, { to })).steps);

  // Catches: an approval without a limit, one that stays behind when an order is over, and one that nobody can end.
  it('is exactly what the open orders need, after each of them, and nothing when the person says so', async () => {
    const c = await w.customer({ usdc: 1_000, weth: 3 });
    w.cow.solving = false;
    const one = await c.order({ sellAmount: '100', atLeast: '0.049', validForSeconds: DAY });
    await c.order({ sellAmount: '50.5', atLeast: '0.024', validForSeconds: DAY });
    expect(await allowed(c)).toMatchObject({ 'USDC orders': 150_500_000n, 'USDC plans': 0n, 'USDC account': 0n });

    const weekly = await c.repeat({ sellPerPart: '10', parts: 4 });
    await c.untilPlan(weekly.planId, 'the repeated order', (p) => p.canStop);
    const more = await c.repeat({ sellPerPart: '20', parts: 2 });
    await c.untilPlan(more.planId, 'the second one', (p) => p.canStop);
    const stop = await c.stop({ sellAmount: '0.5' });
    await c.untilPlan(stop.planId, 'the stop', (p) => p.canStop);
    const all = { 'USDC orders': 150_500_000n, 'USDC plans': 80_000_000n, 'USDC account': 80_000_000n };
    const half = 5n * 10n ** 17n;
    expect(await allowed(c)).toMatchObject({ ...all, 'WETH plans': half, 'WETH account': half });
    expect((await c.judged()).balances[0]).toMatchObject({ orderApproval: 'right', planApproval: 'right', accountApproval: 'right' });

    await c.do((await w.ok<{ steps: Step[] }>('POST', `/v1/plans/${weekly.planId}/stop`, { wallet: c.address })).steps);
    await c.untilPlan(weekly.planId, 'its end', (p) => p.state === 'stopped');
    expect(await allowed(c)).toMatchObject({ 'USDC plans': 40_000_000n, 'USDC account': 40_000_000n });

    const { onChain } = await w.ok<{ onChain: Step }>('POST', `/v1/orders/${one.uid}/cancellation`);
    await c.do([onChain]);
    await c.untilOrder(one.uid, 'cancelled');
    expect((await c.view()).balances[0]).toMatchObject({ allowedForOrders: '150.5', neededForOrders: '50.5', orderApproval: 'high' });
    await approve(c, 'needed');
    expect(await allowed(c)).toMatchObject({ 'USDC orders': 50_500_000n, 'USDC plans': 40_000_000n });

    await approve(c, 'nothing');
    expect(Object.values(await allowed(c))).toEqual([0n, 0n, 0n, 0n, 0n, 0n]);
    w.cow.solving = true;
  });

  // Catches: an order that was called back with a signature, and what it needs is lowered away: whoever has it already would trade it on what is there
  // for the next one.
  it('is what an order called back with a signature needs too, until the chain says that it can’t trade', async () => {
    const c = await w.customer({ usdc: 1_000, weth: 3 });
    w.cow.solving = false;
    const one = await c.order({ sellAmount: '100', atLeast: '0.049', validForSeconds: DAY });
    await c.untilOrder(one.uid, 'open');
    const { typedData } = await w.ok('POST', `/v1/orders/${one.uid}/cancellation`);
    await w.ok('POST', `/v1/orders/${one.uid}/cancel`, { signature: await c.sign(typedData) });
    await c.untilOrder(one.uid, 'cancelled');
    const dollars = async () => (await c.view()).balances[0];
    expect(await dollars()).toMatchObject({ allowedForOrders: '100', neededForOrders: '100', orderApproval: 'right' });
    await approve(c, 'needed');
    expect(await allowed(c)).toMatchObject({ 'USDC orders': 100_000_000n });
    // The next one comes on top of it, so whichever of them trades, the other one still has its own.
    const two = await c.order({ sellAmount: '50', atLeast: '0.0245', validForSeconds: DAY });
    await c.untilOrder(two.uid, 'open');
    expect(await allowed(c)).toMatchObject({ 'USDC orders': 150_000_000n });
    const [late] = w.cow.heldFor(c.address).filter((o) => o.order.sellAmount === '100000000');
    expect(await w.cow.fill(late!)).toBe(true);
    await c.untilOrder(one.uid, 'filled');
    expect(await dollars()).toMatchObject({ allowedForOrders: '50', neededForOrders: '50', orderApproval: 'right' });

    const back = await w.ok('POST', `/v1/orders/${two.uid}/cancellation`);
    await w.ok('POST', `/v1/orders/${two.uid}/cancel`, { signature: await c.sign(back.typedData) });
    await c.untilOrder(two.uid, 'cancelled');
    expect(await dollars()).toMatchObject({ neededForOrders: '50' });
    await c.do([back.onChain]);
    await w.until('the chain’s word', async () => (await dollars())?.neededForOrders === '0');
    await approve(c, 'needed');
    expect(await allowed(c)).toMatchObject({ 'USDC orders': 0n });
    w.cow.solving = true;
  });
});
