// @vitest-environment happy-dom
/** A coin's page while nobody can say what their own wallet holds of it. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import { cell } from '../../live/cell.ts';
import type { Holding, Market, Plug, Preview, Quote, Who } from '../../plug.ts';
import type { FromWallet, WalletNow } from '../../plug/from-wallet.ts';
import type { Asset, Found, MarketsPart } from '../../plug/markets.ts';
import type { Gap, Money } from '../../plug/money.ts';
import { Yours } from '../columns/coin.tsx';
import { HouseIs, type House } from '../columns/kit.tsx';
import { formsOf } from '../glass/stage-ask.ts';
import { Own } from '../glass/stage-own.tsx';
import { asked } from '../glass/asked.tsx';
import { PhoneCoin } from '../phone/coin.tsx';
import { Opens } from '../phone/opens.ts';

vi.mock('../phone/candles.tsx', () => ({ PhoneCandles: () => null }));
vi.mock('../phone/lens.tsx', () => ({ Lens: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T) => ({ is: 'known', value, at: 1 }) as const,
  eth = partial<Asset>({
    id: 'ETH',
    symbol: 'ETH',
    name: 'Ethereum',
    group: 'crypto',
    main: 'ETH-PERP',
    future: 'ETH-PERP',
    own: 'ETH-USDC',
    markets: ['ETH-PERP', 'ETH-USDC'],
    about: null,
  }),
  HAS: WalletNow = {
    coins: ['ETH'],
    wallet: 'ready',
    have: { USDC: '0', ETH: '5' },
    off: null,
    late: null,
    repeats: true,
    most: { days: 90, times: 52 },
    fee: '0',
    gift: null,
  },
  UNREAD: WalletNow = { ...HAS, have: {} },
  NONE: WalletNow = { ...HAS, have: { USDC: '0', ETH: '0' } };
let end: (() => Promise<void>) | null = null;
afterEach(async () => {
  await end?.();
  end = null;
});
async function page(first: WalletNow, what: JSX.Element) {
  const now = cell<WalletNow>(known(first)),
    quote = still(known(partial<Quote>({ mark: '2000', change24h: '0.01' }))),
    plug = partial<Plug>({
      who: still(known<Who>({ as: 'person', name: 'TEST', blocked: null })),
      markets: still(known([partial<Market>({ id: 'ETH-PERP', base: 'ETH', quote: 'USDC', kind: 'perp', priceStep: () => '0.01' })])),
      quotes: still(known({})),
      quote: () => quote,
      positions: still(known([])),
      holdings: still(known<readonly Holding[]>([])),
      orders: still(known([])),
      trades: still(known([])),
      dangers: still(known([])),
      preview: () => partial<Preview>({ size: null, problems: [] }),
      previewChanges: still(known(0)),
      money: partial<Money>({ gaps: still(known<readonly Gap[]>([])), people: still(known([])), ways: still(known([])) }),
      account: still({ is: 'loading' }),
      fromWallet: partial<FromWallet>({ here: still(known(true)), now, items: still(known([])) }),
      daily: partial<MarketsPart>({
        find: (w: string) => (/^eth(ereum)?$/i.test(w) ? [partial<Found>({ asset: eth })] : []),
        assets: still(known([eth])),
        asset: () => still(known(eth)),
        board: still(known({ rows: {}, groups: [] })),
      }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, open: () => undefined })}>
        <Opens.Provider value={() => undefined}>{what}</Opens.Provider>
      </HouseIs.Provider>,
    ),
  );
  end = async () => {
    await act(async () => root.unmount());
    box.remove();
  };
  return {
    plug,
    text: () => box.textContent ?? '',
    bar: (of: string) => [...box.querySelectorAll(of)].map((one) => one.textContent).filter(Boolean),
    turn: (to: WalletNow) => act(async () => now.set(known(to))),
  };
}
const NOT_KNOWN = 'Your balance of it is unknown right now. Your own wallet balance couldn’t be read.';

// Catches: "You have no Ethereum" and no "Sell" for somebody whose wallet holds 5 ETH, after one failed read of that wallet.
it('never says none, and keeps "Sell", while their own wallet couldn’t be read', async () => {
  const phone = await page(UNREAD, <PhoneCoin id="ETH" at={0} />),
    BAR = '.c-bar > :not(.dots)';
  expect(phone.bar(BAR)).toEqual(['Buy', 'Sell', 'Long', 'Short']);
  for (const [to, then] of [
    [HAS, ['Buy', 'Sell', 'Long', 'Short']],
    [UNREAD, ['Buy', 'Sell', 'Long', 'Short']],
    [NONE, ['Buy', 'Long', 'Short']],
  ] as const) {
    await phone.turn(to);
    expect(phone.bar(BAR)).toEqual(then);
  }
  await end?.();

  const list = await page(UNREAD, <Yours a={eth} rows={40} />);
  expect(list.text()).toContain(NOT_KNOWN);
  await list.turn(HAS);
  expect(list.text()).toContain('You have 5 ETH in your own wallet, and none in trading.');
  await list.turn(NONE);
  expect(list.text()).toContain('You have no Ethereum.');
  await end?.();

  const desk = await page(UNREAD, <Own id="ETH" />);
  expect(desk.text()).toContain(NOT_KNOWN);
  expect(desk.bar('.s-do button')).toEqual(['Buy', 'Sell', 'Long', 'Short']);
  await desk.turn(NONE);
  expect(desk.text()).toContain('You have nothing of Ethereum yet.');
});

// Catches: the same said of a wallet that they haven't shown to be theirs, or that is read for the first time.
it('says what is missing where the wallet isn’t proven or read yet', async () => {
  const list = await page({ ...UNREAD, wallet: 'unproven' }, <Yours a={eth} rows={40} />);
  expect(list.text()).toContain(
    'How much ETH your own wallet holds isn’t known until you show that it’s yours. Press Buy, then “From my wallet”.',
  );
  await list.turn({ ...UNREAD, reading: true });
  expect(list.text()).toContain('Checking how much ETH your own wallet holds…');
  expect(list.text()).not.toContain('You have no');
});

// Catches: the same "none" where they ask for it in words.
it('answers no question with none before their own wallet was read', async () => {
  const { plug, turn } = await page(UNREAD, <i />),
    said = (): string[] => {
      const told = asked(plug, 'how much eth do i have', false),
        [sale] = formsOf(plug, 'sell eth');
      return [`${told?.title} ${told?.foot}`, `${sale?.title} ${sale?.note}`];
    };
  for (const to of [UNREAD, { ...UNREAD, wallet: 'unproven' as const }, { ...UNREAD, reading: true as const }]) {
    await turn(to);
    for (const one of said()) {
      expect(one).toMatch(/is unknown right now/);
      expect(one).not.toMatch(/You own no|You have no|You have 0/);
    }
  }
  await turn(HAS);
  for (const one of said()) expect(one).toContain('You have 5 ETH in your own wallet');
  await turn(NONE);
  expect(said()).toEqual([expect.stringContaining('You own no Ethereum'), expect.stringContaining('You have no Ethereum to sell')]);
});
