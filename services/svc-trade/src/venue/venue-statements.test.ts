import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { withdrawalAssetOf, VenueRefusalError, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { composeVenueStatement } from './venue-statements.js';

const a = parseAmount;
const T0 = Date.UTC(2026, 10, 16, 0, 0, 0);
const HOUR = 3_600_000;

function world() {
  const clock = { now: T0 - HOUR };
  const sim = new TestVenueSimulator({ clock: () => new Date(clock.now), markets: TEST_VENUE_MARKETS, chainId: 84532 });
  const trader = (name: string) => {
    const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet venue statement ${name}`)));
    const owner = key.address.toLowerCase();
    const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
    const run = async (intent: VenueIntent) => {
      const prepared = await sim.prepare(account, { role: 'owner', address: owner }, intent);
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return { prepared, outcome: await sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner }) };
    };
    return { account, owner, run };
  };
  return { sim, clock, me: trader('me'), maker: trader('maker') };
}

const order = (owner: string, key: string, side: 'buy' | 'sell', price: string): VenueIntent => ({
  kind: 'place_order',
  symbol: 'BTC-USDC',
  side,
  type: 'limit',
  amount: a('0.001'),
  price: a(price),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: `order:${owner}:${key}`,
  builderFee: null,
});
const parse = (csv: string) => {
  const [head, ...rows] = csv.trimEnd().split('\n');
  const cols = head!.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((v, i) => [cols[i], v])));
};

describe('composeVenueStatement (J-cex-spot-07 #5)', () => {
  it("lists exactly the range's orders, trades and money movements from the venue's records, with their source", async () => {
    const w = world();
    w.sim.deposit(w.me.account, 'USDC', a('1000'), 'chain:statement:before');
    w.sim.deposit(w.maker.account, 'BTC', a('1'), 'chain:statement:maker');
    await w.me.run(order(w.me.owner, 'before', 'buy', '19000'));
    w.clock.now = T0 + HOUR;
    w.sim.deposit(w.me.account, 'USDC', a('50'), 'chain:statement:inside');
    await w.maker.run(order(w.maker.owner, 'ask', 'sell', '20500'));
    await w.me.run(order(w.me.owner, 'take', 'buy', '20500'));
    await w.me.run(order(w.me.owner, 'rest', 'buy', '19500'));
    const out = await w.me.run({
      kind: 'withdraw',
      asset: withdrawalAssetOf({}, 'USDC'),
      amount: a('10'),
      destination: w.me.owner,
      withdrawalKey: `withdraw:${w.me.owner}:d1`,
    });
    w.clock.now = T0 + 25 * HOUR;
    w.sim.deposit(w.me.account, 'USDC', a('5'), 'chain:statement:after');

    const built = await composeVenueStatement(
      { venue: w.sim, account: w.me.account, withdrawalNonces: [out.prepared.nonce] },
      { from: new Date(T0), to: new Date(T0 + 24 * HOUR) },
    );
    const rows = parse(built.csv);
    const ids = (record: string) => rows.filter((r) => r.record === record).map((r) => r.id);
    const name = w.sim.venue.displayName;
    expect(rows.every((r) => r.source === name)).toBe(true);
    expect(ids('order')).toHaveLength(2);
    expect(ids('order')).not.toContain(expect.stringContaining('before'));
    const myFills = (await w.sim.fills(w.me.account, new Date(0))).value;
    expect(myFills).toHaveLength(1);
    expect(ids('trade')).toEqual(myFills.map((f) => f.fillId));
    expect(ids('deposit')).toEqual(['chain:statement:inside']);
    expect(ids('withdrawal')).toEqual([out.prepared.nonce]);
    expect(rows.find((r) => r.record === 'withdrawal')).toMatchObject({ direction: 'out', amount: '10', asset: 'USDC' });
    expect(built).toMatchObject({ orders: 2, trades: myFills.length, movements: 2, liquidations: 0 });
  });

  // Catches: the futures account's dollars called "USDC-PERP", the exchange's inner name, in the file a person downloads (#16951).
  it("names the futures account's dollars USDC in a deposit, a withdrawal and its fee", async () => {
    const w = world();
    const futures = 'USDC-PERP';
    w.sim.venue = { ...w.sim.venue, withdrawalAssets: { USDC: futures } };
    w.sim.deposit(w.me.account, futures, a('50'), 'chain:statement:futures');
    const out = await w.me.run({
      kind: 'withdraw',
      asset: withdrawalAssetOf(w.sim.venue, 'USDC'),
      amount: a('10'),
      destination: w.me.owner,
      withdrawalKey: `withdraw:${w.me.owner}:f1`,
    });
    expect((await w.sim.withdrawal(w.me.account, out.prepared.nonce)).value?.asset).toBe(futures);

    const { csv } = await composeVenueStatement(
      { venue: w.sim, account: w.me.account, withdrawalNonces: [out.prepared.nonce] },
      { from: new Date(T0 - 2 * HOUR), to: new Date(T0 + HOUR) },
    );
    const rows = parse(csv);
    expect(rows.map((r) => [r.record, r.amount, r.asset, r.fee_asset])).toEqual([
      ['deposit', '50', 'USDC', ''],
      ['withdrawal', '10', 'USDC', 'USDC'],
    ]);
  });

  // Catches: a file of money that isn't real handed to an accountant or a bank as if it were.
  it('says in every line that the money of our own exchange isn’t real', async () => {
    const w = world();
    w.sim.venue = { ...w.sim.venue, displayName: 'Practice', practice: true };
    w.sim.deposit(w.me.account, 'USDC', a('50'), 'chain:statement:ours');
    await w.me.run(order(w.me.owner, 'o1', 'buy', '50000'));
    const { csv } = await composeVenueStatement(
      { venue: w.sim, account: w.me.account, withdrawalNonces: [] },
      { from: new Date(T0 - 2 * HOUR), to: new Date(T0 + HOUR) },
    );
    expect(parse(csv).map((r) => [r.record, r.source])).toEqual([
      ['order', 'INTAFACED (not real money)'],
      ['deposit', 'INTAFACED (not real money)'],
    ]);
  });

  it('fails as incomplete where the venue keeps no order history, rather than leave orders out', async () => {
    const w = world();
    const venue = Object.assign(Object.create(Object.getPrototypeOf(w.sim)), w.sim, { orderHistory: undefined });
    await expect(
      composeVenueStatement({ venue, account: w.me.account, withdrawalNonces: [] }, { from: new Date(T0), to: new Date(T0 + HOUR) }),
    ).rejects.toThrow('keeps no order history');
  });

  it("lists each part of each liquidation the venue reports in the range, with the venue's fee and ids (J-derivatives-26 #7)", async () => {
    const w = world();
    const part = (partId: string, at: number, fee: string) => ({
      partId,
      size: a('50'),
      price: a('95.29'),
      fee: a(fee),
      feeAsset: 'USDC',
      liquidatedAt: new Date(at),
    });
    const reported = [
      {
        liquidationId: 'liq-0',
        symbol: 'XCRS-PERP',
        side: 'long',
        state: 'done',
        parts: [part('liq-0-1', T0 - HOUR, '1')],
        startedAt: new Date(T0 - HOUR),
      },
      {
        liquidationId: 'liq-1',
        symbol: 'XCRS-PERP',
        side: 'long',
        state: 'done',
        parts: [part('liq-1-1', T0 + HOUR, '47.645')],
        startedAt: new Date(T0 + HOUR),
      },
    ] as const;
    const asked: Date[] = [];
    const venue = Object.assign(Object.create(Object.getPrototypeOf(w.sim)), w.sim, {
      liquidations: async (_account: UserVenueAccount, since: Date) => {
        asked.push(since);
        return { value: reported.filter((l) => l.startedAt.getTime() >= since.getTime()), asOf: new Date(T0 + 2 * HOUR) };
      },
    });
    const built = await composeVenueStatement(
      { venue, account: w.me.account, withdrawalNonces: [] },
      { from: new Date(T0), to: new Date(T0 + 24 * HOUR) },
    );
    expect(asked).toEqual([new Date(T0)]);
    const rows = parse(built.csv).filter((r) => r.record === 'liquidation');
    expect(rows).toEqual([
      expect.objectContaining({
        record: 'liquidation',
        id: 'liq-1-1',
        time: new Date(T0 + HOUR).toISOString(),
        source: w.sim.venue.displayName,
        market: 'XCRS-PERP',
        side: 'long',
        status: 'done',
        price: '95.29',
        amount: '50',
        fee: '47.645',
        fee_asset: 'USDC',
        source_ref: 'liq-1',
      }),
    ]);
    expect(built.liquidations).toBe(1);
  });

  it('lists no liquidation where the venue refuses its liquidation read not_offered, and fails on any other refusal (#14479)', async () => {
    const w = world();
    const refusing = (code: 'not_offered' | 'venue_down') =>
      Object.assign(Object.create(Object.getPrototypeOf(w.sim)), w.sim, {
        liquidations: async () => {
          throw new VenueRefusalError({ venueId: w.sim.venue.id, code, detail: 'TEST venue simulator does not offer liquidations' });
        },
      });
    const range = { from: new Date(T0), to: new Date(T0 + HOUR) };
    const built = await composeVenueStatement({ venue: refusing('not_offered'), account: w.me.account, withdrawalNonces: [] }, range);
    expect(built.liquidations).toBe(0);
    expect(parse(built.csv).filter((r) => r.record === 'liquidation')).toEqual([]);
    await expect(
      composeVenueStatement({ venue: refusing('venue_down'), account: w.me.account, withdrawalNonces: [] }, range),
    ).rejects.toBeInstanceOf(VenueRefusalError);
  });
});
