import { describe, expect, it } from 'vitest';
import type { TradeDeskSnapshot, TradeDeskSnapshotResult } from '@intafaced/contracts/trade-desk-snapshot';
import { MemoryTelegramStore } from './store.js';
import { nearestLiquidation, TelegramDesk } from './desk.js';
import { webhookSecretMatches } from './wire.js';

const T0 = new Date('2026-11-25T10:00:00Z');
const WEEK = '2026-11-23T00:00:00.000Z';
const USER = 'user-1';
const CHAT = '700100';

function snapshot(over: Partial<TradeDeskSnapshot> = {}): TradeDeskSnapshot {
  return {
    state: 'read',
    test: true,
    asOf: T0.toISOString(),
    weekStart: WEEK,
    accounts: [
      {
        owner: '0x1111111111111111111111111111111111111111',
        subAccount: null,
        accountValue: '1000',
        marginUsed: '500',
        marginUse: '50',
        unrealisedPnl: '10',
        positions: [
          {
            symbol: 'BTC-PERP',
            side: 'long',
            size: '0.01',
            entryPrice: '90000',
            markPrice: '91000',
            unrealisedPnl: '10',
            margin: '500',
            liquidationPrice: '60000',
          },
        ],
      },
    ],
    fills: [],
    week: { asset: 'USDC', realisedPnl: '0', fees: '0', profit: '0' },
    dayStart: '2026-11-25T00:00:00.000Z',
    today: { asset: 'USDC', realisedPnl: '0', fees: '0', profit: '0' },
    ...over,
  };
}

function rig(opts: { token?: boolean } = {}) {
  let now = T0;
  let desk: TradeDeskSnapshotResult = snapshot();
  const sent: { chatId: string; text: string }[] = [];
  const reads: { userId: string; since: string }[] = [];
  const store = new MemoryTelegramStore();
  const rang: { id: string; text: string; at: Date }[] = [];
  const codes = ['code-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'code-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'code-cccccccccccccccccccccccccccccccc'];
  const service = new TelegramDesk({
    store,
    transport:
      opts.token === false
        ? null
        : {
            send: async (chatId, text) => {
              sent.push({ chatId, text });
            },
          },
    reader: {
      read: async (input) => {
        reads.push(input);
        return desk;
      },
    },
    rang: async (userId, since) => (userId === USER ? rang.filter((one) => one.at >= since) : []),
    now: () => now,
    bot: '@intafaced_test_bot',
    testBot: true,
    newCode: () => codes.shift() ?? 'code-exhausted',
  });
  return {
    service,
    store,
    sent,
    rang,
    reads,
    at: (d: Date) => {
      now = d;
    },
    desk: (next: TradeDeskSnapshotResult) => {
      desk = next;
    },
    message: (text: string, chatId = CHAT, type = 'private') =>
      service.handleUpdate({ update_id: 1, message: { chat: { id: Number(chatId), type, username: 'jcd21_trader' }, text } }),
  };
}

async function linked() {
  const r = rig();
  const { code } = await r.service.issueLinkCode(USER);
  await r.message(`/start ${code}`);
  r.sent.length = 0;
  return r;
}

describe('linking needs a one-time code from the account settings', () => {
  it('a group or channel chat is never linked and never gets figures, so only the person sees them', async () => {
    const r = rig();
    const { code } = await r.service.issueLinkCode(USER);
    for (const type of ['group', 'supergroup', 'channel']) {
      await r.message(`/start ${code}`, '-100500', type);
      expect(r.sent.at(-1)).toEqual({ chatId: '-100500', text: expect.stringContaining('only in a private chat') });
    }
    expect(await r.store.linkByChat('-100500')).toBeNull();
    await r.message(`/start ${code}`);
    expect(r.sent.at(-1)?.text).toContain('Linked');
    await r.message('/positions', CHAT, 'group');
    expect(r.sent.at(-1)?.text).toContain('only in a private chat');
    expect(r.reads).toEqual([]);
  });

  it('refuses a /start with no code, a wrong code and an expired code', async () => {
    const r = rig();
    const { code } = await r.service.issueLinkCode(USER);
    await r.message('/start');
    expect(r.sent.at(-1)?.text).toContain('one-time code');
    await r.message('/start code-wrong');
    expect(r.sent.at(-1)?.text).toContain('not valid');
    r.at(new Date(T0.getTime() + 5 * 60_000));
    await r.message(`/start ${code}`);
    expect(r.sent.at(-1)?.text).toContain('not valid');
    expect(await r.service.status(USER)).toMatchObject({ state: 'unlinked' });
  });

  it('a new code replaces the last unused one, and the store keeps only its digest', async () => {
    const r = rig();
    const first = await r.service.issueLinkCode(USER);
    const second = await r.service.issueLinkCode(USER);
    expect(JSON.stringify(r.store.dump())).not.toContain(second.code);
    await r.message(`/start ${first.code}`);
    expect(r.sent.at(-1)?.text).toContain('not valid');
    await r.message(`/start ${second.code}`);
    expect(r.sent.at(-1)?.text).toContain('Linked');
  });

  it('unlinking stops the alerts and the commands for that chat', async () => {
    const r = await linked();
    await r.service.unlink(USER);
    expect(await r.service.status(USER)).toMatchObject({ state: 'unlinked' });
    await r.message('/positions');
    expect(r.sent.at(-1)?.text).toContain('not linked');
    r.desk(snapshot({ fills: [fill('f1')] }));
    expect((await r.service.sweep()).raised).toBe(0);
  });
});

function fill(fillId: string, over: Partial<TradeDeskSnapshot['fills'][number]> = {}): TradeDeskSnapshot['fills'][number] {
  return {
    fillId,
    symbol: 'BTC-PERP',
    side: 'buy',
    price: '91000',
    amount: '0.01',
    realisedPnl: null,
    fee: '0.4',
    feeAsset: 'USDC',
    filledAt: new Date(T0.getTime() + 1000).toISOString(),
    ...over,
  };
}

describe('an alert that rang', () => {
  // Catches: an alert that stays unsaid because the exchange can't be read, one that is said at every look, or one from before the chat was theirs.
  it('reaches the chat once, also while the exchange can’t be read', async () => {
    const r = await linked();
    r.desk({ state: 'unavailable', code: 'trade.desk_snapshot_unavailable' });
    r.rang.push({ id: 'old', text: 'Before the link', at: new Date(T0.getTime() - 1) });
    r.rang.push({ id: 'n1', text: 'BTC-PERP crossed 65,000', at: new Date(T0.getTime() + 1000) });
    expect(await r.service.sweep()).toMatchObject({ unread: 1, raised: 1, sent: 1 });
    await r.service.sweep();
    expect(r.sent).toEqual([{ chatId: CHAT, text: 'BTC-PERP crossed 65,000' }]);
  });
});

describe('the position nearest liquidation', () => {
  const p = (symbol: string, mark: string, liq: string | null) => ({
    symbol,
    side: 'long' as const,
    size: '1',
    entryPrice: mark,
    markPrice: mark,
    unrealisedPnl: '0',
    margin: '1',
    liquidationPrice: liq,
  });
  it('is the one whose mark is nearest its liquidation price as a share of the mark; one with none reported is left out', () => {
    expect(nearestLiquidation([p('BTC-PERP', '60000', '54000'), p('ETH-PERP', '3000', '2850'), p('SOL-PERP', '100', null)])?.symbol).toBe(
      'ETH-PERP',
    );
    expect(nearestLiquidation([p('SOL-PERP', '100', null)])).toBeNull();
  });
});

describe('the webhook secret', () => {
  const SECRET = 's'.repeat(40);

  it('matches only the configured secret, and a missing or short configured secret refuses everything', () => {
    expect(webhookSecretMatches(SECRET, SECRET)).toBe(true);
    expect(webhookSecretMatches(SECRET, `${SECRET.slice(0, -1)}t`)).toBe(false);
    expect(webhookSecretMatches(SECRET, undefined)).toBe(false);
    expect(webhookSecretMatches(undefined, '')).toBe(false);
    expect(webhookSecretMatches('short', 'short')).toBe(false);
  });
});
