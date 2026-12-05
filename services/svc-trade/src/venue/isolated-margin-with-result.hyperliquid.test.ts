import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { HyperliquidTestnetUserVenue } from '@intafaced/venue-hyperliquid';
import type { UserVenueAccount } from '@intafaced/venue-contracts';
import { VenueRiskAlerts } from './risk-alerts.js';
import { VenueAutoTopUp } from './auto-top-up.js';

/**
 * An isolated position's "margin with its result" on Hyperliquid, read through the real adapter from the venue's own
 * recorded test-network answer (`packages/venue-hyperliquid/src/fixtures/liquidation-positions.json`, first isolated
 * row). Every figure is TEST.
 *
 * The venue's `marginUsed` for an isolated position already holds its unrealised result: it is `rawUsd` plus the
 * signed position value. For the HYPE short: 109.261646 − 102.06006 = 7.201586 = marginUsed, with unrealizedPnl
 * −2.69064. So the margin with its result is 7.201586, and the margin posted is 7.201586 + 2.69064 = 9.892226.
 * Counting the result a second time reads 4.510946: a loss counted twice (alerts fire early, a top-up moves the
 * trader's funds while the position still holds more than the level) and a gain counted twice (alerts fire late).
 */

interface RecordedPosition {
  coin: string;
  szi: string;
  marginUsed: string;
  unrealizedPnl: string;
  leverage: { type: string; value: number; rawUsd?: string };
}
const recorded: { meta: unknown; opened: { position: RecordedPosition }[] } = JSON.parse(
  fs.readFileSync(new URL('../../../../packages/venue-hyperliquid/src/fixtures/liquidation-positions.json', import.meta.url), 'utf8'),
);
const HYPE_SHORT = recorded.opened.find((o) => o.position.coin === 'HYPE' && o.position.szi === '-1.11')!.position;
const SYMBOL = 'HYPE-PERP';
const OWNER = `0x${'a1'.repeat(20)}`;
const a = parseAmount;
/** What the venue says backs the position now: its `marginUsed`. */
const MARGIN_WITH_RESULT = '7.201586';

const unanswered: string[] = [];

/** The real Hyperliquid adapter answering the recorded listing and the recorded position. */
function hyperliquid() {
  unanswered.length = 0;
  const answers: Record<string, unknown> = {
    meta: recorded.meta,
    spotMeta: { tokens: [], universe: [] },
    userFees: { userCrossRate: '0', userAddRate: '0' },
    clearinghouseState: { marginSummary: { accountValue: '0' }, withdrawable: '0', assetPositions: [{ position: HYPE_SHORT }] },
  };
  return new HyperliquidTestnetUserVenue({
    appEnv: 'test',
    fetch: async (_url, init) => {
      const { type } = JSON.parse(init.body);
      const answer = answers[type];
      if (answer === undefined) unanswered.push(type);
      return { ok: answer !== undefined, status: answer === undefined ? 400 : 200, text: async () => JSON.stringify(answer ?? null) };
    },
  });
}

describe('an isolated Hyperliquid position’s margin with its result is counted once', () => {
  it('the recorded answer is what this test says it is', () => {
    expect(HYPE_SHORT).toMatchObject({
      marginUsed: MARGIN_WITH_RESULT,
      unrealizedPnl: '-2.69064',
      leverage: { type: 'isolated', rawUsd: '109.261646' },
    });
  });

  it('risk alerts: the margin with its result is the venue’s 7.201586, not 4.510946', async () => {
    const venue = hyperliquid();
    const engine = new VenueRiskAlerts({
      door: {
        account: async (owner: string): Promise<UserVenueAccount> => ({ venueId: venue.venue.id, owner, subAccount: null }),
        venue: async () => venue,
      } as never,
      store: { setting: async () => null, alerts: async () => [] } as never,
      notices: { publish: async () => undefined },
      now: () => new Date('2026-12-05T00:00:00Z'),
    });
    const view = await engine.get({ userId: 'u1' } as never, OWNER, SYMBOL);
    expect(view.position?.marginWithResult).toBe(formatAmount(a(MARGIN_WITH_RESULT)));
  });

  it('auto top-up: a margin of 7.2 with a trigger level of 5 arms (above the level), it does not read as 4.51 and stay disarmed', async () => {
    const venue = hyperliquid();
    const armedCalls: boolean[] = [];
    const engine = new VenueAutoTopUp({
      door: { venue: async () => venue } as never,
      store: {
        enabled: async () => [
          {
            id: 's1',
            userId: 'u1',
            venueId: venue.venue.id,
            owner: OWNER,
            symbol: SYMBOL,
            triggerLevel: a('5'),
            amountEach: a('10'),
            cap: a('100'),
            enabled: true,
            run: 1,
            armed: false,
            stopped: null,
            nextSequence: 1,
            createdAt: new Date(0),
            updatedAt: new Date(0),
          },
        ],
        adds: async () => [],
        permission: async () => ({ agentAddress: `0x${'c1'.repeat(20)}`, cap: a('100') }),
        setArmed: async (_id: string, armed: boolean) => {
          armedCalls.push(armed);
        },
      } as never,
      keySeed: 'TEST-seed',
      freeze: null,
      now: () => new Date('2026-12-05T00:00:00Z'),
    });
    await engine.tick();
    expect(unanswered).toEqual([]);
    expect(armedCalls).toEqual([true]);
  });
});
