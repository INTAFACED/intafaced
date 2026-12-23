import { describe, expect, it } from 'vitest';
import { hurtFixture, stopOrder } from '../features/trade/risk/__fixtures__/hurt-fixture';
import type { OwnRisk } from '../features/trade';
import { searchAnswerCopy } from './search-answer-copy';
import type { AnswerRow } from './search-answers';
import { readAsk } from './search-ask';
import { answerRisk, type RiskWorld } from './search-hurt';
import { searchHurtCopy } from './search-hurt-copy';

type Account = OwnRisk['account'];
type Own = Partial<Pick<Account, 'orders' | 'protections' | 'markets'>> & Partial<OwnRisk>;

function ask(name: Parameters<typeof hurtFixture>[0] | 'nothing', typed: string, over: Own & { hidden?: boolean; all?: boolean } = {}) {
  const base = hurtFixture(name === 'nothing' ? 'isolated' : name);
  const { hidden = false, all = false, orders = [], protections = [], markets: listing = base.markets, ...own } = over;
  const account = { ...base, orders, protections, markets: listing, positions: name === 'nothing' ? [] : base.positions };
  const markets = base.markets!.map(({ symbol }) => {
    const coin = symbol.replace(/^xyz:|-PERP$/g, '');
    return { symbol, name: symbol, coin, coinName: coin, perp: true, last: '1', lot: '0.001', desk: `/trade/futures/${symbol}` };
  });
  const read = readAsk(typed, new Map(markets.map(({ coin }) => [coin.toLowerCase(), coin])));
  if (read?.verb !== 'risk') throw new Error(`"${typed}" was not read as a question about risk`);
  const world: RiskWorld = {
    window: {
      markets,
      account: { connected: true, owner: null, hidden, positions: account.positions, orders, spotFree: null },
      onFutures: true,
      spotForm: false,
      typed,
      signedIn: true,
      top: [],
      here: null,
      near: () => null,
      t: searchAnswerCopy.forLocale('en').t,
    },
    own: { account, fills: [], spotOrders: [], cancelsAt: null, reading: false, ...own },
    failed: false,
    when: (at) => at.slice(0, 16),
    now: Date.parse('2026-12-23T04:00:00Z'),
    all,
    t: searchHurtCopy.forLocale('en').t,
  };
  return answerRisk(read, world);
}
const asked = (row: AnswerRow | undefined) => (row?.act.do === 'desk' ? row.act.ask : row?.act.do === 'type' ? row.act.text : undefined);

describe('what can hurt me', () => {
  // Catches: "every position has a stop" beside a stop that sits behind the liquidation, or may never fill.
  it('a stop that can’t help is said to be one, with a price that works beside it', () => {
    const late = ask('isolated', 'no stop', { orders: [stopOrder('xyz:HOOD-PERP', 'buy', '92', '0.047')] });
    expect(late.note).not.toContain('Every position has a stop');
    expect(late.rows).toMatchObject([
      {
        label: 'HOOD short has a stop that comes too late',
        hint: expect.stringContaining('Liquidation comes before your stop at 92.000.'),
      },
    ]);
    expect(asked(late.rows[0])).toMatchObject({ kind: 'stop', symbol: 'xyz:HOOD-PERP', side: 'short', beside: true });
    const limit = ask('isolated', 'no stop', { orders: [stopOrder('xyz:HOOD-PERP', 'buy', '89', '0.047', 'limit')] });
    expect(limit.rows[0]!.label).toBe('HOOD short has a stop that may not fill');
  });

  it('stops that were not read are named as unknown, never as missing', () => {
    const { rows, note } = ask('isolated', 'what can hurt me', { orders: null, protections: null });
    expect(note).toContain('didn’t load, so what they would do is not known');
    expect(rows.some(({ label, hint }) => /no stop/.test(label + hint))).toBe(false);
  });

  it('a liquidation nobody can work out is said, not left out', () => {
    const { rows, note } = ask('contradicts', 'what can hurt me');
    expect(note).toContain('Whether a 10% move would liquidate these is not known: GOLD short, PLTR long, TSLA short.');
    expect(rows.find((row) => row.key === 'crash:10')!.hint).toBe('Whether it would liquidate anything is not known.');
    // Catches: "stays open" on a row whose own liquidation price the move goes past.
    const each = ask('contradicts', 'what if everything rises 90%').rows.map(({ label, hint }) => [label, hint]);
    expect(Object.fromEntries(each)).toEqual({
      'GOLD short': 'That is past its liquidation price, 8,171.52. Only the rest of your account could still hold it.',
      'PLTR long': 'Whether the exchange would liquidate it is not known.',
      'TSLA short': 'Whether the exchange would liquidate it is not known.',
    });
  });
});
