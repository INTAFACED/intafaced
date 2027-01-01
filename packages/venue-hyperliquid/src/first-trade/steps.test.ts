import type http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { seedTestVenue, startTestVenueServer } from '@intafaced/venue-sim';
import type { OwnerWallet } from './wallet.js';
import { firstTrade, type FirstTradePlan } from './steps.js';
import { runningVenue, type RunningVenue } from './venue.js';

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
const run = async (venue: RunningVenue, plan: FirstTradePlan = PLAN) => {
  const lines: string[] = [];
  const chain = { holds: async () => 0n, mined: async () => true };
  const ended = await firstTrade({ venue, owner: wallet, chain, plan, say: (line) => lines.push(line), tradingKey: made('trader') }).then(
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

  it('closes what it opened when a step goes wrong in between, and says so', async () => {
    const { sim, venue } = await exchange();
    let answers = 0;
    const breaks: RunningVenue = {
      ...venue,
      // The order is in, and then the exchange can't be asked for its position once.
      positions: async (...asked) => {
        answers += 1;
        if (answers === 2) throw new Error('the line broke');
        return await venue.positions(...asked);
      },
    };
    const { lines, ended } = await run(breaks);
    expect(ended).toBe('the line broke');
    expect(lines.join('\n')).toMatch(/stopped with 0\.001 open: closing it[^]*nothing is open any more/);
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    expect((await sim.positions(account)).value).toEqual([]);
    expect((await sim.openOrders(account)).value).toEqual([]);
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
