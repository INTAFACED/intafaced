import type http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type UserVenueCircleRoute } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer } from '@intafaced/venue-sim';
import type { Chain, OwnerWallet } from './wallet.js';
import { firstTrade, type FirstTradePlan } from './steps.js';
import { runningVenue, VenueSaidNo, type RunningVenue } from './venue.js';

const made = (name: string) => keccak256(toHex(`intafaced TEST first trade ${name}`));
const key = privateKeyToAccount(made('owner'));
const owner = key.address.toLowerCase();
const wallet: OwnerWallet = {
  address: owner,
  signAction: async (prepared) => await key.sign({ hash: `0x${prepared.digest.slice(2)}` }),
  signPermission: async () => '0x',
  send: async () => '0x',
};
let server: http.Server | null = null;
afterEach(() => void server?.close());

async function exchange() {
  const started = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 });
  server = started.server;
  await seedTestVenue(started.sim, { symbols: new Set(['BTC-PERP']) });
  started.sim.deposit({ venueId: started.sim.venue.id, owner, subAccount: null }, 'USDC', a('1000'), 'deposit:test:first-trade');
  started.sim.declareExitsWithEntry(true);
  started.sim.setTriggerSources('BTC-PERP', ['mark']);
  const over = await runningVenue(started.url);
  return { sim: started.sim, venue: { ...over, realMoney: async () => ({ real: false }) as const } satisfies RunningVenue };
}
const PLAN: FirstTradePlan = { run: 'test-1', symbol: 'BTC-PERP', usd: a('60'), withdraw: null, deposit: null, fee: null };
const run = async (
  venue: RunningVenue,
  plan: FirstTradePlan = PLAN,
  more: {
    readonly clock?: () => Date;
    readonly wait?: (ms: number) => Promise<void>;
    readonly chain?: Chain;
    readonly owner?: OwnerWallet;
    readonly tradingKey?: `0x${string}`;
  } = {},
) => {
  const lines: string[] = [];
  const ended = await firstTrade({
    venue,
    owner: wallet,
    chain: { holds: async () => 0n, mined: async () => true },
    plan,
    say: (line) => lines.push(line),
    tradingKey: made(`trader ${plan.run}`),
    ...more,
  }).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  return { lines, ended };
};

describe('the first trade', () => {
  it('goes in with its stop, half out, all out, and the account moved by exactly that', async () => {
    const { sim, venue } = await exchange();
    const { lines, ended } = await run(venue);
    expect(ended, lines.join('\n')).toBeNull();
    const said = lines.join('\n');
    for (const words of [
      'the stop covers: 0.001',
      'the position left: 0.0005',
      'no order left',
      'the balance, to the last digit',
      'the trading key is ended',
    ])
      expect(said).toContain(words);
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    expect((await sim.positions(account)).value).toEqual([]);

    // The same name never trades twice, whatever became of the first run.
    const again = await run(venue);
    expect(again.ended).toMatch(/went out before, and there is no second one\. Look at Positions/);
    expect(again.lines.join('\n')).not.toContain('nothing was bought');
    expect((await sim.fills(account, new Date(0))).value).toHaveLength(3);
  });

  it('looks again when a look gets no answer, and closes what it opened when a figure is another one', async () => {
    const { sim, venue } = await exchange();
    // The first look is at the clock and the second asks whether something is open already: the third is after the order.
    let answers = 0;
    const once = (bad: RunningVenue['positions']): RunningVenue => {
      answers = 0;
      return { ...venue, positions: async (...asked) => await ((answers += 1) === 3 ? bad : venue.positions)(...asked) };
    };
    const broken = once(async () => {
      throw new Error('the line broke');
    });
    expect((await run(broken, { ...PLAN, run: 'broken-line' })).ended).toBeNull();
    const other = once(async (...asked) => {
      const seen = await venue.positions(...asked);
      return { ...seen, value: seen.value.map((one) => ({ ...one, size: a('0.002') })) };
    });
    const { lines, ended } = await run(other);
    expect(ended).toBe('the position: we have 0.001, the exchange says 0.002');
    expect(lines.join('\n')).toMatch(/stopped with 0\.001 open: closing it[^]*nothing is open any more/);
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    expect((await sim.positions(account)).value).toEqual([]);
    expect((await sim.openOrders(account)).value).toEqual([]);
  });

  // Catches: a right account called wrong because Hyperliquid rounds the result it writes on a fill (-0.012775 for -0.01278), and a wrong one passed.
  it('works out the balance from what was paid and got, never from the result on each fill, and ends on any other figure', async () => {
    const { venue } = await exchange();
    const rounded: RunningVenue = {
      ...venue,
      fills: async (...asked) => {
        const seen = await venue.fills(...asked);
        const off = (made: bigint | null) => (made === null ? null : made + a('0.000005'));
        return { ...seen, value: seen.value.map((f) => ({ ...f, realisedPnl: f.side === 'sell' ? off(f.realisedPnl) : f.realisedPnl })) };
      },
    };
    expect((await run(rounded, { ...PLAN, run: 'rounded' })).ended).toBeNull();

    let passed = 0;
    let looks = 0;
    const time = { clock: () => new Date(Date.now() + passed), wait: async (ms: number) => void (passed += ms) };
    const less: RunningVenue = {
      ...venue,
      balances: async (...asked) => {
        const seen = await venue.balances(...asked);
        const gone = (looks += 1) === 1 ? 0n : a('0.00001');
        return { ...seen, value: seen.value.map((b) => ({ ...b, total: b.total - gone })) };
      },
    };
    expect((await run(less, { ...PLAN, run: 'less' }, time)).ended).toMatch(/^the balance: we have/);
  });

  // Catches: a trading key that lives on because the minute had no room for its end, and an order or a second signature sent for the same reason.
  it('sends the same signature for the end of the key again when there was no room for it', async () => {
    const { venue } = await exchange();
    const signatures: string[] = [];
    const full = (kind: string): RunningVenue => ({
      ...venue,
      submit: async (prepared, signature) => {
        if (prepared.intent.kind !== kind) return await venue.submit(prepared, signature);
        signatures.push(signature.signature);
        if (signatures.length === 1) throw new VenueSaidNo('spent for 1 s more', 0.001);
        return await venue.submit(prepared, signature);
      },
    });
    expect((await run(full('revoke_agent'), { ...PLAN, run: 'full-key' })).ended).toBeNull();
    expect(signatures).toHaveLength(2);
    expect(signatures[1]).toBe(signatures[0]);

    signatures.length = 0;
    expect((await run(full('place_orders'), { ...PLAN, run: 'full-order' })).ended).toBe('spent for 1 s more');
    expect(signatures).toHaveLength(1);
  });

  // Catches: "nothing is open" about an order that got no answer and fills after it was said.
  it('closes an order that got no answer and filled late, and says nothing is open only when it can no longer fill', async () => {
    const { sim, venue } = await exchange();
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    for (const lands of [true, false]) {
      let passed = 0;
      let late: (() => Promise<unknown>) | null = null;
      let lasts = 0;
      // Once the order is on its way the exchange answers 50 seconds late, so our clock alone would say too early that it is over.
      const time = {
        clock: () => new Date(Date.now() + passed),
        wait: async (ms: number) => {
          passed += ms;
          if (lands && passed > 66_000) await late?.().finally(() => (late = null));
        },
      };
      const held: RunningVenue = {
        ...venue,
        positions: async (...asked) => ({
          ...(await venue.positions(...asked)),
          asOf: new Date(Date.now() + passed - (late === null && lasts === 0 ? 0 : 50_000)),
        }),
        submit: async (prepared, signature) => {
          if (prepared.intent.kind !== 'place_orders') return await venue.submit(prepared, signature);
          lasts = (prepared.signedExpiryMs ?? Infinity) - Date.now() - passed;
          late = () => venue.submit(prepared, signature);
          return { definite: false, reason: 'timeout' };
        },
      };
      const { lines, ended } = await run(held, { ...PLAN, run: `late-${lands}` }, time);
      const said = lines.join('\n');
      expect(ended).toMatch(/the order: the exchange doesn't show it/);
      expect(lasts).toBeLessThanOrEqual(30_000);
      expect(said.includes('stopped with 0.001 open: closing it')).toBe(lands);
      expect(said).toContain('nothing is open any more');
      expect(said).not.toMatch(/^bought|nothing was bought/m);
      if (!lands) expect(passed).toBeGreaterThan(82_000);
      expect((await sim.positions(account)).value).toEqual([]);
      expect((await sim.openOrders(account)).value).toEqual([]);
    }
  });

  // Catches: "the money is still in the wallet" about a deposit whose answer got lost and that had paid, so that somebody pays it a second time.
  it('a deposit pressed twice pays once and goes on, and one that took nothing never says where the money is', async () => {
    const { venue } = await exchange();
    const address = (n: string) => `0x${n.repeat(40)}`;
    const route: UserVenueCircleRoute = {
      chainId: 42_161,
      network: 'Arbitrum One',
      token: address('1'),
      tokenDecimals: 6,
      address: address('2'),
      asset: 'USDC-PERP',
      minimum: '1.2',
      confirmations: null,
      warning: null,
      credits: 'sender',
      arrivalSeconds: 60,
      circle: { fee: '0.2', domain: 19, forwarder: address('3'), tokenName: 'USD Coin', tokenVersion: '2' },
    };
    for (const paid of [true, false]) {
      let held = 60_000_000n;
      const payer: OwnerWallet = {
        ...wallet,
        signPermission: async (permission) =>
          await key.signTypedData({
            ...permission,
            message: {
              ...permission.message,
              value: BigInt(permission.message.value),
              validAfter: 0n,
              validBefore: BigInt(permission.message.validBefore),
            },
          }),
        send: async () => {
          if (paid) held -= 50_000_000n;
          return '0x22';
        },
      };
      const arrives: RunningVenue['arrivals'] = async (...asked) => ({
        ...(await venue.arrivals(...asked)),
        value: [{ arrivalId: 'a', kind: 'deposit', asset: 'USDC-PERP', amount: a('49.8'), arrivedAt: new Date() }],
      });
      const { lines, ended } = await run(
        { ...venue, circleDeposit: async () => route, arrivals: arrives },
        { ...PLAN, run: `deposit-${paid}`, deposit: a('50') },
        { owner: payer, chain: { holds: async () => held, mined: async () => false } },
      );
      const said = lines.join('\n');
      if (paid) {
        expect(ended, said).toBeNull();
        expect(said).toMatch(/an earlier press paid, and 0x22 took nothing[^]*left the wallet: 50[^]*less the fee of 0\.2: 49\.8/);
      } else expect(ended).toMatch(/took nothing\. An earlier try may have paid/);
    }
  });

  // Catches: a second trade under one release, by another name or at another price, and "nothing was bought" about an order that may be on its way.
  it('one release lets one trade through, also when nobody knows what became of its order', async () => {
    const { sim, venue } = await exchange();
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    const signed = {
      real: true,
      refused: null,
      commit: 'a'.repeat(40),
      allows: ['trade'],
      accounts: [owner],
      largest: '100',
      largestPerDay: '1000',
      endsAt: '2027-01-11T12:00:00.000Z',
    } as const;
    const counted = new Set<string>();
    const ordersOf = (release: Omit<typeof signed, 'endsAt'> & { endsAt: string }, dies = false): RunningVenue => ({
      ...venue,
      realMoney: async (order) => ({ ...release, counted: order !== undefined && counted.has(order) }),
      submit: async (prepared, signature) => {
        if (prepared.intent.kind !== 'place_orders') return await venue.submit(prepared, signature);
        const key = prepared.intent.orders[0]?.clientOrderKey ?? '';
        counted.add(venueClientOrderId(sim.venue.id, key).toLowerCase());
        if (dies) throw new Error('TEST the computer went off');
        return await venue.submit(prepared, signature);
      },
    });
    const real = { ...PLAN, run: null };
    expect((await run(ordersOf(signed), { ...PLAN, run: 'second' })).ended).toMatch(/--name is not taken here/);
    expect((await run(ordersOf(signed), real)).ended).toBeNull();
    for (const plan of [real, { ...real, usd: a('40') }])
      expect((await run(ordersOf(signed), plan)).ended).toMatch(/the order of this lock went out before.*Look at Positions.*close there/);
    expect((await sim.fills(account, new Date(0))).value).toHaveLength(3);

    // Another window's order goes out while this one is still at its money: this one asks again before it takes a key.
    const late = { ...signed, endsAt: '2027-01-13T12:00:00.000Z' };
    let asks = 0;
    const window = ordersOf(late);
    const beside: RunningVenue = {
      ...window,
      realMoney: async (order) => ({ ...(await window.realMoney(order)), counted: order !== undefined && (asks += 1) > 1 }) as never,
    };
    const second = await run(beside, real, { tradingKey: made('trader beside') });
    expect(second.ended).toMatch(/went out before/);
    expect(second.lines.join('\n')).not.toMatch(/trading key|nothing was bought/);

    // Two new signatures are another trade. This time the program is gone with its order on the way, and the exchange knows of none.
    const next = { ...signed, endsAt: '2027-01-12T12:00:00.000Z' };
    const gone = await run(ordersOf(next, true), real, { tradingKey: made('trader next') });
    expect(gone.lines.join('\n')).toContain('the order goes out now');
    expect(gone.lines.join('\n')).not.toMatch(/^bought|nothing was bought/m);
    expect(gone.lines.at(-1)).toMatch(/the order went out.*Look at Positions.*Then shut the lock: a new try is another day/);
    const after = await run(ordersOf(next), real);
    expect(after.ended).toMatch(/went out before.*Look at Positions/);
    expect(after.lines.join('\n')).not.toMatch(/nothing was bought|another name/);
    expect((await sim.fills(account, new Date(0))).value).toHaveLength(3);
  });

  // Catches: a deposit paid and then never seen because the clock runs ahead, or an order refused as too late because it runs behind.
  it('says that the clock is off before anything is paid or signed', async () => {
    const { sim, venue } = await exchange();
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    const asked: string[] = [];
    const watched: OwnerWallet = { ...wallet, signPermission: async (_, words) => (asked.push(words), '0x') };
    for (const [off, says] of [
      [60_000, /clock is 60 seconds ahead of the exchange's/],
      [-60_000, /clock is 60 seconds behind the exchange's/],
    ] as const) {
      let passed = off;
      const time = { clock: () => new Date(Date.now() + passed), wait: async (ms: number) => void (passed += ms) };
      const there: RunningVenue = {
        ...venue,
        positions: async (...q) => ({ ...(await venue.positions(...q)), asOf: new Date(Date.now() + passed - off) }),
      };
      const { lines, ended } = await run(there, { ...PLAN, run: `clock${off}`, deposit: a('50') }, { ...time, owner: watched });
      expect(ended).toMatch(says);
      expect(lines.at(-1)).toContain('nothing was bought');
    }
    expect(asked).toEqual([]);
    expect((await sim.agents(account)).value).toEqual([]);
  });

  it('does nothing behind a shut lock, for an account the release does not name, or beside a trade that is already there', async () => {
    const { sim, venue } = await exchange();
    const release = {
      real: true,
      refused: null,
      counted: false,
      commit: 'a'.repeat(40),
      allows: ['trade'],
      accounts: [`0x${'1'.repeat(40)}`],
      largest: '100',
      largestPerDay: '150',
      endsAt: '2027-01-11T12:00:00.000Z',
    } as const;
    const shut = await run({ ...venue, realMoney: async () => ({ real: true, refused: 'refused: there is no release', counted: false }) });
    expect(shut.ended).toBe('the lock is shut: refused: there is no release');
    expect((await run({ ...venue, realMoney: async () => release })).ended).toMatch(/does not name/);
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    expect((await sim.agents(account)).value).toEqual([]);

    await run(venue, { ...PLAN, run: 'first' });
    const wrong = await run(
      { ...venue, realMoney: async () => ({ ...release, accounts: [owner] }) },
      { ...PLAN, run: null, usd: a('5000') },
    );
    expect(wrong.ended).toMatch(/only \S+ is free/);
  });
});
