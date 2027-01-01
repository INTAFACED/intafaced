import { afterEach, describe, expect, it } from 'vitest';
import { subAccountTransferAssetOf } from '@intafaced/venue-contracts';
import { hyperliquidFace, numberOf } from './hyperliquid-face.js';
import { a, BTC, exit, market, order, person, send, world, type World } from './practice.testkit.js';

const [member, leader, ours] = ['member', 'leader', 'ours'].map(person) as [
  ReturnType<typeof person>,
  ReturnType<typeof person>,
  ReturnType<typeof person>,
];
const at = (who: typeof member): string => who.wallet.address.toLowerCase();
const fee = { builder: at(ours), feeBps: a('0.5'), shares: [{ address: at(leader), perHundredThousand: 60_000 }] };

let w: World;
const opened: World[] = [];
afterEach(() => opened.splice(0).forEach((one) => one.close()));
async function open() {
  opened.push((w = world()));
  w.live('BTC', { bid: '50000', ask: '50001' });
  await send(w, member, { kind: 'approve_builder_fee', builder: at(ours), maxFeeBps: a('0.5') });
  const ask = hyperliquidFace(w.venue);
  return { ask: (type: string, more: object = {}) => ask({ type, user: at(member), ...more }) as Promise<never> };
}
const buy = (amount: string) => market('buy', { amount, price: '50100', builderFee: fee });

describe('the same books in Hyperliquid’s words', () => {
  // Catches: a leader's statement that is off by a digit, or that says money came which no trade explains.
  it('what the leader earned is exactly their part of what each trade says it paid', async () => {
    const { ask } = await open();
    for (const amount of ['0.01272', '0.00031', '0.0333']) await send(w, member, buy(amount));
    const fills: { builderFee: string; fee: string; px: string; sz: string; oid: number; tid: number }[] = await ask('userFillsByTime', {
      startTime: 0,
    });
    expect(fills.map((f) => f.builderFee)).toEqual(['0.0318', '0.000775', '0.083251']);
    // 60% of each, down to a hundred-millionth, as the exchange itself does it.
    const { builderRewards } = (await ask('referral', { user: at(leader) })) as { builderRewards: string };
    expect(builderRewards).toBe('0.0694956');
    expect((await ask('referral', { user: at(ours) })) as unknown).toEqual({ builderRewards: '0.0463304' });
    expect(new Set(fills.map((f) => f.tid)).size).toBe(3);
  });

  // Catches: an order that can't be found again by the number its trade names, or whose traded size is read wrong.
  it('an order is the same one by its id, by its number, in the lists and on its trades', async () => {
    const { ask } = await open();
    await send(w, member, buy('0.01'));
    await send(w, member, order('buy', { amount: '0.02', price: '40000', builderFee: fee }));
    const [resting] = (await ask('frontendOpenOrders')) as { oid: number; cloid: string; sz: string; origSz: string }[];
    expect(resting).toMatchObject({ coin: 'BTC', side: 'B', limitPx: '40000', sz: '0.02', origSz: '0.02' });
    const history = (await ask('historicalOrders')) as { order: { oid: number; cloid: string; sz: string }; status: string }[];
    expect(history.map((o) => [o.status, o.order.sz])).toEqual([
      ['open', '0.02'],
      ['filled', '0'],
    ]);
    const [fill] = (await ask('userFills')) as { oid: number; cloid: string }[];
    expect(fill!.oid).toBe(history[1]!.order.oid);
    for (const { order: one } of history)
      for (const oid of [one.oid, one.cloid])
        expect(await ask('orderStatus', { oid })).toMatchObject({ status: 'order', order: { order: one } });
    expect(await ask('orderStatus', { oid: `0x${'0'.repeat(32)}` })).toEqual({ status: 'unknownOid' });
  });

  it('says what is held, how much may be charged, and everything at one moment', async () => {
    const { ask } = await open();
    await send(w, member, buy('0.01'));
    await send(w, member, exit('stop_loss', 'sell', { amount: '0.01', at: '48000' }));
    const view = (await ask('webData2')) as {
      clearinghouseState: { time: number; assetPositions: unknown[] };
      openOrders: { cloid: string }[];
    };
    expect(view.clearinghouseState).toMatchObject({ time: w.now, assetPositions: [{ position: { coin: 'BTC', szi: '0.01' } }] });
    expect(view.openOrders).toHaveLength(1);
    expect(await ask('maxBuilderFee', { builder: at(ours) })).toBe(5);
    expect(await ask('maxBuilderFee', { builder: at(leader) })).toBe(0);
  });

  // Catches: a coin that was bought itself, taken for its future: then a position never fits its trades.
  it('keeps the coin itself apart from its future', async () => {
    const { ask } = await open();
    await send(w, member, market('buy', { symbol: 'BTC-USDC', amount: '0.01', price: '50100' }));
    expect(((await ask('userFills')) as { coin: string }[]).map((f) => f.coin)).toEqual(['BTC-USDC']);
  });

  // Catches: what a member's strategy trades on an account beside their main one, which pays the leader and stands in no statement.
  it('an account beside the main one answers at its own address', async () => {
    const { ask } = await open();
    const made = await send(w, member, { kind: 'create_sub_account', name: 'run one', subAccountKey: 'test:beside:1' });
    const id = made.definite && made.accepted ? made.venueRef! : '';
    const run = { ...member, account: { ...member.account, subAccount: id } };
    await send(w, member, {
      kind: 'sub_account_transfer',
      subAccount: id,
      direction: 'into_sub_account',
      asset: subAccountTransferAssetOf({}, 'USDC'),
      amount: a('1000'),
      moveKey: 'test:beside:2',
    });
    await send(w, run, buy('0.01'));
    const at = { user: id.toUpperCase().replace('0X', '0x') };
    const [fill, ...more] = (await ask('userFillsByTime', { startTime: 0, ...at })) as { oid: number; builderFee: string }[];
    expect(more).toEqual([]);
    expect(fill).toMatchObject({ builderFee: '0.025' });
    expect(await ask('orderStatus', { oid: fill!.oid, ...at })).toMatchObject({ order: { status: 'filled' } });
    expect(await ask('clearinghouseState', at)).toMatchObject({ assetPositions: [{ position: { szi: '0.01' } }] });
    expect(await ask('userFillsByTime', { startTime: 0 })).toEqual([]);
  });

  // Catches: an order that filled in part told as ended, so that whatever it trades later never reaches the leader's pay.
  it('an order that filled in part still waits, with what is left of it', async () => {
    const { ask } = await open();
    await send(w, member, order('buy', { amount: '0.02', price: '49000', builderFee: fee }));
    w.book('BTC', { bid: '48990', ask: '49000', size: '0.005' });
    w.now += 1_000;
    const [first, ...more] = (await ask('openOrders')) as { oid: number; sz: string; origSz: string }[];
    expect(more).toEqual([]);
    expect(first).toMatchObject({ sz: '0.015', origSz: '0.02' });
    expect(await ask('orderStatus', { oid: first!.oid })).toMatchObject({ order: { status: 'open', order: { sz: '0.015' } } });
    w.live('BTC', { bid: '48000', ask: '48001' });
    expect(await ask('openOrders')).toEqual([]);
    expect(await ask('orderStatus', { oid: first!.oid })).toMatchObject({ order: { status: 'filled', order: { sz: '0' } } });
    expect(((await ask('userFillsByTime', { startTime: 0 })) as { oid: number }[]).map((f) => f.oid)).toEqual([first!.oid, first!.oid]);
  });

  // Catches: one forced close after which nobody can read any trade of that member any more, so their leader's pay stands still.
  it('a forced close is a trade like any other, with a number of its own and no id of ours', async () => {
    const { ask } = await open();
    await send(w, member, { kind: 'update_leverage', symbol: BTC, leverageBps: 400_000, marginMode: 'cross' });
    await send(w, member, buy('5'));
    await send(w, member, order('sell', { amount: '5', price: '60000', builderFee: fee, reduceOnly: true }));
    w.now += 1_000;
    w.live('BTC', { bid: '47000', ask: '47001' });
    w.now += 60_000;
    w.live('BTC', { bid: '46000', ask: '46001' });
    const fills = (await ask('userFillsByTime', { startTime: 0 })) as {
      oid: number;
      tid: number;
      cloid: string | null;
      builderFee: string;
    }[];
    expect(fills.length).toBeGreaterThan(1);
    expect(fills[0]).toMatchObject({ builderFee: '12.50025', cloid: expect.stringMatching(/^0x/) });
    for (const forced of fills.slice(1)) expect(forced).toMatchObject({ cloid: null, builderFee: '0' });
    expect(new Set(fills.flatMap((f) => [f.tid, f.oid])).size).toBeGreaterThanOrEqual(fills.length + 1);
    expect(fills.slice(1).every((f) => f.oid !== fills[0]!.oid)).toBe(true);
    expect(await ask('openOrders')).toEqual([]);
  });

  // Catches: two orders or trades under one number, or a number that JSON rounds.
  it('gives every name a whole number of its own, and stops rather than reuse one', () => {
    const names = ['0123abcd-1-1', '0123abcd-1-2', '0123abcd-2-1', '0123abce-1-1', 'fffffff-262143-4194303'];
    const numbers = names.map(numberOf);
    expect(new Set(numbers).size).toBe(names.length);
    expect(numbers.every(Number.isSafeInteger)).toBe(true);
    expect(() => numberOf('0123abcd-1-4194304')).toThrow('run out');
    expect(() => numberOf('')).toThrow('no number');
  });
});
