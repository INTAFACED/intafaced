// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { ApiClient } from '../../../shared/api';
import { createWait, type NewWait, type PriceAlert } from './notify-api';

const HALF: NewWait = {
  symbol: 'BTC-PERP',
  direction: 'below',
  targetPrice: '44000',
  wait: {
    sentence: 'if btc hits 44000, close half',
    frame: null,
    plan: { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 },
    owner: `0x${'1'.repeat(40)}`,
    held: '0.5',
  },
};
const uncertain = { ok: false, reason: 'uncertain', message: 'TEST no answer' } as const;

/** Our service: it writes every order it is asked to, and `lost` says which of its answers never arrive. */
let rows: PriceAlert[];
let lost: Set<'create' | 'list'>;
const api: ApiClient = {
  call: async (record: { path: string }, input: unknown) => {
    if (record.path === 'notify.alerts')
      return lost.has('list') ? { ...uncertain, reason: 'unreachable' } : { ok: true, data: { items: rows } };
    const { symbol, direction, targetPrice, wait } = input as NewWait;
    const kept = { ...wait, plan: Object.fromEntries(Object.entries(wait.plan).reverse()) };
    const row = {
      id: `w${rows.length + 1}`,
      userId: 'u',
      marketId: symbol,
      direction,
      targetPrice: `${targetPrice}.00`,
      status: 'active',
      wait: kept,
    };
    rows = [row as never, ...rows];
    return lost.has('create') ? uncertain : { ok: true, data: { alert: row } };
  },
} as never;
const press = async (wait = HALF) => {
  const said = await createWait(api, wait, 'u');
  return said.ok ? said.data.alert.id : said.reason;
};

beforeEach(() => {
  rows = [];
  lost = new Set();
});

describe('writing down an order that waits', () => {
  // Catches: one order that waits twice, because the answer to writing the first got lost and Enter was pressed again.
  it('finds the one that was written when the answer got lost', async () => {
    lost.add('create');
    expect([await press(), await press(), rows.length]).toEqual(['w1', 'w1', 1]);
  });

  it('says it doesn’t know while nothing answers, and the next press finds it', async () => {
    lost.add('create');
    const first = press();
    lost.add('list');
    expect([await first, rows.length]).toEqual(['uncertain', 1]);
    expect([await press(), rows.length]).toEqual(['unreachable', 1]);
    lost.clear();
    expect([await press(), rows.length]).toEqual(['w1', 1]);
  });

  // Catches: another order, or one that is over, taken for the one that was just asked for.
  it('writes one that is not the same beside it', async () => {
    await press();
    const other = (wait: Partial<NewWait['wait']>, more: Partial<NewWait> = {}) =>
      press({ ...HALF, ...more, wait: { ...HALF.wait, ...wait } });
    await other({ plan: { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 25 } });
    await other({ held: '1' });
    await other({ owner: `0x${'2'.repeat(40)}` });
    await other({ frame: '1h' });
    await other({}, { targetPrice: '43000' });
    await other({}, { direction: 'above' });
    expect(rows).toHaveLength(7);
    rows = rows.map((row) => ({ ...row, status: 'cancelled' }));
    expect([await press(), rows.length]).toEqual(['w8', 8]);
  });
});
