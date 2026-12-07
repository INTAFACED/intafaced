import { describe, expect, it } from 'vitest';
import { moversOf } from './movers-model';
import type { MoneyRow } from './portfolio-source';

const row = (asset: string, changeRatio: string | null, extra: Partial<MoneyRow> = {}): MoneyRow => ({
  asset,
  class: 'crypto',
  amount: '1',
  usdValue: '100',
  usdChange24h: changeRatio === null ? null : '1',
  changeRatio,
  share: null,
  priceSymbol: `${asset}-USDT`,
  priceUsd: '100',
  ...extra,
});

describe('moversOf', () => {
  it('leaves dollar coins and unpriced coins out, names coins with no 24 h figure, and keeps a flat coin apart', () => {
    const view = {
      rows: [
        row('USDT', '0', { class: 'cash' }),
        row('ZED', null, { usdValue: null, priceUsd: null, priceSymbol: null }),
        row('NEW', null),
        row('FLAT', '0'),
        row('UP', '0.001'),
      ],
    };
    const movers = moversOf(view);
    expect(movers.best.map((r) => r.asset)).toEqual(['UP']);
    expect(movers.worst).toEqual([]);
    expect(movers.flat.map((r) => r.asset)).toEqual(['FLAT']);
    expect(movers.unranked).toEqual(['NEW']);
  });
});
