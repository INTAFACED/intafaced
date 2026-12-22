import { describe, expect, it } from 'vitest';
import { MESSAGE_KEYS } from '@intafaced/i18n';
import { MemoryNotifyStore, type InsertNotificationInput, type NotifyStore } from './store.js';
import { NotifyService } from './notify-service.js';
import { renderInboxCopy } from './channels/render.js';
import {
  MARKET_HALT_BODY_KEY,
  MARKET_HALT_KIND,
  MARKET_HALT_TITLE_KEY,
  notifyOwnersOfMarketHalt,
  type HaltJournal,
  type RestingOrder,
} from './market-halt-notice.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ORDER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORDER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORDER_OTHER_MARKET = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function service(store: NotifyStore = new MemoryNotifyStore()): NotifyService {
  return new NotifyService(store, { fanoutEnabled: true });
}

function journal(epoch = 'halt-epoch-1'): HaltJournal & { unhaltCalls: number } {
  const state = { halted: true, unhaltCalls: 0, marketId: 'BTC-USDT', epoch };
  return {
    marketId: state.marketId,
    epoch: state.epoch,
    get halted() {
      return state.halted;
    },
    unhalt() {
      state.unhaltCalls += 1;
      state.halted = false;
    },
    get unhaltCalls() {
      return state.unhaltCalls;
    },
  };
}

function order(overrides: Partial<RestingOrder> = {}): RestingOrder {
  return {
    orderId: ORDER_A,
    ownerId: OWNER,
    marketId: 'BTC-USDT',
    status: 'open',
    ...overrides,
  };
}

class TimeoutStore extends MemoryNotifyStore {
  override async insert(_input: InsertNotificationInput): Promise<{ inserted: boolean; notification: null }> {
    throw new Error('notice timeout');
  }
}

describe('TRD-0201 market halt notice', () => {
  it('stores one notice for the owner and leaves the open order open', async () => {
    const notify = service();
    const halt = journal();
    const resting = order();
    const second = order({ orderId: ORDER_B });
    const elsewhere = order({ orderId: ORDER_OTHER_MARKET, marketId: 'ETH-USDT', ownerId: OTHER });

    const result = await notifyOwnersOfMarketHalt(notify, {
      journal: halt,
      orders: [resting, second, elsewhere],
    });

    expect(result.written).toBe(1);
    expect(halt.halted).toBe(true);
    expect(halt.unhaltCalls).toBe(0);
    expect(resting.status).toBe('open');
    expect(second.status).toBe('open');
    expect(elsewhere.status).toBe('open');

    const rows = await notify.list({ userId: OWNER, limit: 20, unreadOnly: false });
    expect(rows.items).toHaveLength(1);
    const row = rows.items[0]!;
    expect(row.kind).toBe(MARKET_HALT_KIND);
    expect(row.kind).not.toBe('trade.fill');
    expect(row.titleKey).toBe(MARKET_HALT_TITLE_KEY);
    expect(row.bodyKey).toBe(MARKET_HALT_BODY_KEY);
    expect(row.params.marketId).toBe('BTC-USDT');
    expect(row.params.epoch).toBe('halt-epoch-1');
    expect(row.params.submits).toBe('refused');
    expect(row.params.cancels).toBe('available');
    expect(row.params.orderIds).toEqual([ORDER_A, ORDER_B]);

    expect(MESSAGE_KEYS).toContain(MARKET_HALT_TITLE_KEY);
    expect(MESSAGE_KEYS).toContain(MARKET_HALT_BODY_KEY);
    const copy = renderInboxCopy(row, 'en');
    expect(copy.title).toBe('Market halted');
    expect(copy.body).toBe('New submits on BTC-USDT are refused. Cancels remain available.');
    expect(await notify.unreadCount(OTHER)).toBe(0);
  });

  it('does not store a second notice for the same halt epoch', async () => {
    const notify = service();
    const halt = journal();
    const resting = order();

    await notifyOwnersOfMarketHalt(notify, { journal: halt, orders: [resting] });
    const again = await notifyOwnersOfMarketHalt(notify, { journal: halt, orders: [resting] });

    expect(again.written).toBe(0);
    expect(await notify.unreadCount(OWNER)).toBe(1);
    expect(resting.status).toBe('open');
    expect(halt.halted).toBe(true);
    expect(halt.unhaltCalls).toBe(0);
  });

  it('stores the notice when the owner is offline', async () => {
    const notify = service();
    const halt = journal();
    const resting = order();

    const result = await notifyOwnersOfMarketHalt(notify, {
      journal: halt,
      orders: [resting],
      onlineUserIds: new Set(),
    });

    expect(result.written).toBe(1);
    expect(await notify.unreadCount(OWNER)).toBe(1);
    expect(resting.status).toBe('open');
    expect(halt.unhaltCalls).toBe(0);
  });

  it('does not unhalt the market when the notice times out', async () => {
    const notify = service(new TimeoutStore());
    const halt = journal();
    const resting = order();

    const result = await notifyOwnersOfMarketHalt(notify, { journal: halt, orders: [resting] });

    expect(result.written).toBe(0);
    expect(result.deliveryFailed).toBe(true);
    expect(halt.halted).toBe(true);
    expect(halt.unhaltCalls).toBe(0);
    expect(resting.status).toBe('open');
  });
});
