import type http from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { seedTestVenue, startTestVenueServer } from '@intafaced/venue-sim';
import { stopAfterHalf } from './stop-after-half.js';
import { runningVenue, type RunningVenue } from './venue.js';

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST stop after half')));
const owner = { address: key.address, signAction: async (p: { digest: string }) => await key.sign({ hash: `0x${p.digest.slice(2)}` }) };
const BTC = 'BTC-PERP';
let server: http.Server | null = null;
afterEach(() => void server?.close());

async function look(change: (venue: RunningVenue) => RunningVenue, falls: boolean) {
  const started = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 });
  server = started.server;
  const { sim } = started;
  await seedTestVenue(sim, { symbols: new Set([BTC]) });
  const account = { venueId: sim.venue.id, owner: key.address.toLowerCase(), subAccount: null };
  sim.deposit(account, 'USDC', a('1000'), 'deposit:test:stop-after-half');
  sim.declareExitsWithEntry(true);
  sim.setTriggerSources(BTC, ['mark']);
  const mark = (await sim.markets(null)).value.find((m) => m.symbol === BTC)!.mark;
  const venue = change({ ...(await runningVenue(started.url)), realMoney: async () => ({ real: false }) });
  const lines: string[] = [];
  const answer = await stopAfterHalf({
    venue,
    owner,
    run: 'test',
    symbol: BTC,
    halfUsd: a('40'),
    say: (line) => lines.push(line),
    wait: async () => {
      if (falls && mark.known) sim.setMark(BTC, (mark.value * 99n) / 100n);
    },
  }).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
  return { answer, lines: lines.join('\n'), open: (await sim.positions(account)).value, resting: (await sim.openOrders(account)).value };
}

// Catches: a stop larger than what is left that sells more than that, one that leaves some of it open, and a trade this look leaves behind.
it('sees an oversized stop sell only what is left, and leaves nothing open when it never fires', async () => {
  const fired = await look((venue) => venue, true);
  expect([fired.answer, fired.open, fired.resting], fired.lines).toEqual([true, [], []]);
  expect(fired.lines).toMatch(/0\.0007 left, and its stop at .* is for 0\.0014\b/);
  expect(fired.lines).toContain('the stop fired and sold 0.0007');
  const never = await look((venue) => venue, false);
  expect([never.answer, never.open, never.resting], never.lines).toEqual([false, [], []]);
});

// Catches: this look calling it right although the exchange says the stop covers less, may open a trade, or turned the trade around.
it.each([
  ['covers less', { remaining: a('0.0001') }, /the stop covers 0\.0001 of 0\.0007/],
  ['may open a trade', { reduceOnly: false }, /may open a trade on the other side/],
])('stops when a stop %s', async (_, other, says) => {
  const seen = await look(
    (venue) => ({
      ...venue,
      openOrders: async (...asked) => {
        const read = await venue.openOrders(...asked);
        return { ...read, value: read.value.map((one) => ({ ...one, ...other })) };
      },
    }),
    true,
  );
  expect(seen.answer).toMatch(says);
  expect([seen.open, seen.resting]).toEqual([[], []]);
});

it('never runs where money is real', async () => {
  const seen = await look((venue) => ({ ...venue, realMoney: async () => ({ real: true, refused: 'TEST shut' }) as never }), true);
  expect([seen.answer, seen.open]).toEqual(['this looks at a stop with TEST money only', []]);
});
