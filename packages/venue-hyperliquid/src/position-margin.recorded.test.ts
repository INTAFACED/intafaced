import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { add, parseAmount, sub, ZERO } from '@intafaced/ledger-client/money';
import type { UserVenueAccount } from '@intafaced/venue-contracts';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue } from './venue.js';

/**
 * A position's `margin` is the margin posted, without its result, on the venue's own recorded test-network answers
 * (`fixtures/liquidation-positions.json`). Every figure is TEST.
 *
 * An isolated position's `marginUsed` is `rawUsd` plus its signed value, so it already holds the unrealised result; the
 * margin posted is that less the result, and the margin with its result (what risk alerts and auto top-up judge) is the
 * venue's `marginUsed` again. A cross position's `marginUsed` is its value over its leverage, with no result in it.
 */

interface Position {
  coin: string;
  szi: string;
  positionValue: string;
  unrealizedPnl: string;
  marginUsed: string;
  leverage: { type: 'isolated' | 'cross'; value: number; rawUsd?: string };
}
interface Recorded {
  meta: unknown;
  opened: { position: Position }[];
  accounts: { clearinghouseState: { assetPositions: { position: Position }[] } }[];
}
const recorded: Recorded = JSON.parse(fs.readFileSync(new URL('./fixtures/liquidation-positions.json', import.meta.url), 'utf8'));
const a = parseAmount;
const account: UserVenueAccount = { venueId: HL_TESTNET_VENUE_ID, owner: `0x${'1'.repeat(40)}`, subAccount: null };

async function positionsOf(held: readonly Position[]) {
  const answers: Record<string, unknown> = {
    meta: recorded.meta,
    spotMeta: { tokens: [], universe: [] },
    clearinghouseState: { marginSummary: { accountValue: '0' }, withdrawable: '0', assetPositions: held.map((position) => ({ position })) },
  };
  const venue = new HyperliquidTestnetUserVenue({
    appEnv: 'test',
    fetch: async (_url, init) => {
      const { type } = JSON.parse(init.body);
      const answer = answers[type];
      return { ok: answer !== undefined, status: answer === undefined ? 400 : 200, text: async () => JSON.stringify(answer ?? null) };
    },
  });
  return (await venue.positions(account)).value;
}

const all = [
  ...recorded.opened.map((o) => o.position),
  ...recorded.accounts.flatMap((h) => h.clearinghouseState.assetPositions.map((p) => p.position)),
];

describe('a Hyperliquid position’s margin is the margin posted, its result counted once', () => {
  it('the recorded HYPE short: marginUsed 7.201586 holds its −2.69064 result, so 9.892226 was posted', async () => {
    const [p] = await positionsOf([recorded.opened[0]!.position]);
    expect(p).toMatchObject({ symbol: 'HYPE-PERP', marginMode: 'isolated', margin: a('9.892226'), unrealisedPnl: a('-2.69064') });
    // The margin with its result is the venue's own marginUsed.
    expect(add(p!.margin, p!.unrealisedPnl)).toBe(a('7.201586'));
  });

  for (const position of all) {
    it(`${position.leverage.type} ${position.szi} ${position.coin}: margin and result add to what the venue holds`, async () => {
      const [p] = await positionsOf([position]);
      if (position.leverage.type === 'isolated') {
        // marginUsed is rawUsd plus the signed value: the recorded answer is what this test says it is.
        const signedValue = position.szi.startsWith('-') ? sub(ZERO, a(position.positionValue)) : a(position.positionValue);
        expect(add(a(position.leverage.rawUsd!), signedValue)).toBe(a(position.marginUsed));
        expect(p!.margin).toBe(sub(a(position.marginUsed), a(position.unrealizedPnl)));
        expect(add(p!.margin, p!.unrealisedPnl)).toBe(a(position.marginUsed));
      } else {
        expect(p!.margin).toBe(a(position.marginUsed));
      }
    });
  }
});
