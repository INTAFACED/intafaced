import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { TestPolledProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import type { VenueHoldingsChange } from './where-holdings-change';

type Load = (signal: AbortSignal) => Promise<{ ok: boolean; data?: VenueHoldingsChange } | null>;
const state = vi.hoisted(() => ({ api: {} as Record<string, unknown> }));

vi.mock('../../trade', async (original) => ({ ...(await original<typeof import('../../trade')>()), useVenueApi: () => state.api }));

import { WhereHoldingsChange } from './WhereHoldingsChange';
import { whereCopy } from './where-it-sits-copy';

const OWNER = '0x00000000000000000000000000000000000000aa';
const DAY = 86_400_000;
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY).toISOString();

/** The card, drawn from what its own read makes of the venue's answers. */
async function card({
  total,
  giftDaysAgo,
  departures,
  withdrawals = [],
}: {
  total: string;
  giftDaysAgo: number;
  departures?: readonly object[];
  withdrawals?: readonly object[];
}) {
  const asOf = at(0);
  const answer = (value: unknown) => async () => ({ ok: true, data: { value, asOf } });
  const trade = { symbol: 'BTC-PERP', price: '90000', amount: '0.01', role: 'taker', venueFee: '0.5', builderFee: '0', feeAsset: 'USDC' };
  const fills = [
    { ...trade, fillId: 'open', side: 'buy', realisedPnl: null, filledAt: at(3) },
    { ...trade, fillId: 'close', side: 'sell', price: '88735.6739', realisedPnl: '-12.643261', filledAt: at(2) },
  ];
  state.api = {
    balances: answer([{ asset: 'USDC-PERP', free: total, locked: '0', total }]),
    positions: answer([]),
    markets: answer([{ symbol: 'BTC-PERP', kind: 'perpetual', baseAsset: 'BTC', quoteAsset: 'USDC' }]),
    vaultHoldings: answer({ positions: [] }),
    fills: async (_owner: string, since: string) => ({ ok: true, data: { value: fills.filter((f) => f.filledAt >= since), asOf } }),
    arrivals: answer([{ arrivalId: 'gift', kind: 'transfer_in', asset: 'USDC-PERP', amount: '25', arrivedAt: at(giftDaysAgo) }]),
    fundingPayments: answer([]),
    departures: departures
      ? answer(departures)
      : async () => ({ ok: false, reason: 'refused', code: 'trade.venue.not_offered', message: '' }),
  };
  let load: Load | null = null;
  const Words = () => <WhereHoldingsChange owner={OWNER} prices={null} t={whereCopy.useCopy().t} />;
  const draw = (data: VenueHoldingsChange | null) =>
    renderToString(
      <TestSessionProvider value={{ api: { rest: answer(withdrawals) }, userId: 'TEST-user' }}>
        <TestPolledProvider
          value={(read) => {
            load = read as Load;
            return { data: data as never, failure: null, reload: () => undefined };
          }}
        >
          <Words />
        </TestPolledProvider>
      </TestSessionProvider>,
    );
  draw(null);
  const read = await load!(new AbortController().signal);
  const doc = new Window().document;
  doc.body.innerHTML = draw(read!.data!);
  const cells = [...doc.querySelectorAll('tbody tr')].map((row) => [...row.children].slice(0, 4).map((cell) => cell.textContent));
  return { cells, note: doc.querySelector('[data-then-unknown]')?.textContent ?? null };
}

// Catches: "7 days ago −13.643261 USDC-PERP" on Money (#16812), and an amount shown as fact that the venue's own lists don't add up to.
it('says what was held seven days ago, or that it is not known, and never less than nothing (#16812)', async () => {
  expect(await card({ total: '11.356739', giftDaysAgo: 4 })).toEqual({
    cells: [['USDC', 'No holding yet', '11.356739 USDC', '+11.356739 USDC']],
    note: null,
  });
  expect((await card({ total: '11.356739', giftDaysAgo: 20 })).cells).toEqual([['USDC', '25 USDC', '11.356739 USDC', '−13.643261 USDC']]);
  const missing = await card({ total: '9.356739', giftDaysAgo: 4 });
  expect(missing.cells).toEqual([['USDC', 'Not known', '9.356739 USDC', 'Not known']]);
  expect(missing.note).toContain('isn’t in the lists we read');
});

// Catches: "Not known" for a tester who sent money out, though the venue lists it (#16897), and a withdrawal signed here taken off twice.
it('counts what was sent out, and a withdrawal in both lists once (#16897)', async () => {
  const send = {
    departureId: 's',
    kind: 'transfer_out',
    asset: 'USDC-PERP',
    amount: '5',
    destination: OWNER,
    accountFee: '0.6066',
    leftAt: at(1),
  };
  const listed = {
    departureId: 'w',
    kind: 'withdrawal',
    asset: 'USDC-PERP',
    amount: '2',
    destination: null,
    accountFee: '1',
    leftAt: at(1),
  };
  const signed = { asset: 'USDC-PERP', status: 'done', fee: { known: false }, requestedAt: at(1), askedAt: at(1) };
  const read = await card({
    total: '1.750139',
    giftDaysAgo: 4,
    departures: [send, { ...listed, nonce: '11' }],
    withdrawals: [
      { ...signed, nonce: '11', amount: '3' },
      { ...signed, nonce: '12', amount: '1', status: 'pending' },
    ],
  });
  expect(read).toEqual({ cells: [['USDC', 'No holding yet', '1.750139 USDC', '+1.750139 USDC']], note: null });
});
