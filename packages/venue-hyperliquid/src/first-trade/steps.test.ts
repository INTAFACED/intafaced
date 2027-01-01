import type http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { seedTestVenue, startTestVenueServer } from '@intafaced/venue-sim';
import type { OwnerWallet } from './wallet.js';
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
  time: { readonly clock?: () => Date; readonly wait?: (ms: number) => Promise<void> } = {},
) => {
  const lines: string[] = [];
  const chain = { holds: async () => 0n, mined: async () => true };
  const ended = await firstTrade({
    venue,
    owner: wallet,
    chain,
    plan,
    say: (line) => lines.push(line),
    tradingKey: made(`trader ${plan.run}`),
    ...time,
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
    expect((await run(venue)).ended).toMatch(/already placed its order/);
    expect((await sim.fills(account, new Date(0))).value).toHaveLength(3);
  });

  it('looks again when a look gets no answer, and closes what it opened when a figure is another one', async () => {
    const { sim, venue } = await exchange();
    let answers = 0;
    const once = (bad: RunningVenue['positions']): RunningVenue => {
      answers = 0;
      return { ...venue, positions: async (...asked) => await ((answers += 1) === 2 ? bad : venue.positions)(...asked) };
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
      // Our clock runs 50 seconds ahead of the exchange's, so ours alone would say too early that it is over.
      const time = {
        clock: () => new Date(Date.now() + passed),
        wait: async (ms: number) => {
          passed += ms;
          if (lands && passed > 66_000) await late?.().finally(() => (late = null));
        },
      };
      const held: RunningVenue = {
        ...venue,
        positions: async (...asked) => ({ ...(await venue.positions(...asked)), asOf: new Date(Date.now() + passed - 50_000) }),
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
      if (!lands) expect(passed).toBeGreaterThan(82_000);
      expect((await sim.positions(account)).value).toEqual([]);
      expect((await sim.openOrders(account)).value).toEqual([]);
    }
  });

  it('does nothing behind a shut lock, for an account the release does not name, or beside a trade that is already there', async () => {
    const { sim, venue } = await exchange();
    const release = {
      real: true,
      refused: null,
      commit: 'a'.repeat(40),
      allows: ['trade'],
      accounts: [`0x${'1'.repeat(40)}`],
      largest: '100',
      largestPerDay: '150',
      endsAt: '2027-01-11T12:00:00.000Z',
    } as const;
    const shut = await run({ ...venue, realMoney: async () => ({ real: true, refused: 'refused: there is no release' }) });
    expect(shut.ended).toBe('the lock is shut: refused: there is no release');
    expect((await run({ ...venue, realMoney: async () => release })).ended).toMatch(/does not name/);
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    expect((await sim.agents(account)).value).toEqual([]);

    await run(venue, { ...PLAN, run: 'first' });
    const wrong = await run({ ...venue, realMoney: async () => ({ ...release, accounts: [owner] }) }, { ...PLAN, usd: a('5000') });
    expect(wrong.ended).toMatch(/only \S+ is free/);
  });
});
