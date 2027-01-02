// @vitest-environment happy-dom
/** Orders from somebody's own wallet on both faces, with a service that is held in the hand. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Known, Live, Plug } from '../../plug.ts';
import type { FromWallet, WalletAsk, WalletNow, WalletOrder, WalletOutcome, WalletReviewed } from '../../plug/from-wallet.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { soon } from '../columns/home.tsx';
import { needs, type Page } from '../columns/trail.ts';
import { SellForm } from '../phone/forms.tsx';
import { Opens } from '../phone/opens.ts';
import { useSureWallet } from './acts.ts';
import { useCountedOn } from './form.ts';
import { GlassFromWallet, GlassSwap, GlassWalletOrder, GlassWalletPlace, SureWallet } from './glass.tsx';
import { CoinWalletLines, PhoneFromWallet, PhoneSureWallet, PhoneSwap, PhoneWalletOrder, PhoneWalletPlace } from './phone.tsx';
import { factsOf } from './words.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now: Known<T> = { is: 'known', value, at: 0 };
    return { read: () => now, watch: () => () => undefined };
  },
  nothing: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => undefined },
  SOON = Date.now() + 3_600_000,
  now: WalletNow = {
    coins: ['ETH'],
    wallet: 'ready',
    have: { USDC: '100', ETH: '1' },
    calls: { ETH: 'WETH' },
    off: null,
    late: null,
    repeats: true,
    most: { days: 90, times: 52 },
    fee: '0',
    gift: null,
  },
  order = (some: Partial<WalletOrder>): WalletOrder => ({
    id: 'o1',
    do: 'at price',
    side: 'buy',
    coin: 'ETH',
    gives: { asset: 'USDC', amount: '50' },
    least: { asset: 'ETH', amount: '0.025' },
    price: '2000',
    at: SOON - 7_200_000,
    ends: SOON,
    state: 'waits',
    final: false,
    words: null,
    got: null,
    may: ['stop'],
    stopping: 'signature',
    proof: null,
    ...some,
  }),
  STOP: WalletAsk = { do: 'stop', side: 'sell', coin: 'ETH', give: '1', price: '1800', days: 30, opened: 1 },
  reviewed = (ask: WalletAsk, some: Partial<WalletReviewed> = {}): WalletReviewed =>
    partial<WalletReviewed>({
      id: 'r1',
      ask,
      gives: { asset: 'ETH', amount: '1' },
      least: { asset: 'USDC', amount: '1746' },
      about: null,
      price: '1746',
      fee: '0',
      network: null,
      transactions: 2,
      takes: { asset: 'ETH', amount: '0.0004' },
      fuel: { asset: 'ETH', amount: '1' },
      ends: SOON,
      permits: [{ asset: 'ETH', most: '1', needed: '0', for: 'plans' }],
      each: null,
      asks: 2,
      stop: null,
      open: [],
      until: Date.now() + 60_000,
      ...some,
    }),
  wallet = (some: Partial<FromWallet>): FromWallet =>
    partial<FromWallet>({
      here: live(true),
      now: live(now),
      items: live([]),
      permits: live([]),
      aside: live([]),
      look: () => [],
      quote: async () => ({ about: '0.025', least: '0.0248' }),
      ...some,
    });
let box: HTMLElement, root: Root, opened: (Page | null)[];
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  opened = [];
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});
const asset = (symbol: string) =>
  partial<NonNullable<ReturnType<NonNullable<Plug['daily']>['asset']>['read']>>({
    id: symbol,
    symbol,
    name: symbol,
    main: null,
    own: null,
    markets: [],
  } as never);
const plugOf = (fromWallet: FromWallet | undefined): Plug =>
  partial<Plug>({
    markets: live([]),
    holdings: live([]),
    positions: live([]),
    orders: live([]),
    fills: live([]),
    dangers: live([]),
    holds: live([]),
    events: live([]),
    quotes: live({}),
    who: live({ as: 'person', name: 'TEST', next: null } as never),
    account: nothing,
    quote: () => nothing,
    daily: partial<NonNullable<Plug['daily']>>({
      asset: (id) => live(asset(id) as never),
      assets: live([]),
      alerts: live({ list: [] }) as never,
    }),
    ...(fromWallet ? { fromWallet } : {}),
  });
async function show(plug: Plug, what: JSX.Element): Promise<void> {
  const house = partial<House>({ plug, open: (_lane, _at, _id, page) => void opened.push(page) });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <Opens.Provider value={(page) => void opened.push(page as Page | null)}>{what}</Opens.Provider>
      </HouseIs.Provider>,
    ),
  );
}
const button = (words: string): HTMLButtonElement | undefined =>
  [...box.querySelectorAll('button')].find((b) => b.textContent!.startsWith(words));
const press = (words: string): Promise<void> => act(async () => button(words)!.click());

/** Held until it is full, as a hand does it. */
const hold = async (words: string): Promise<void> => {
  const on = button(words)!;
  on.setPointerCapture = () => undefined;
  await act(async () => void on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 1 })));
};

// Catches: "Your wallet $0.00" beside "$10,000.00 in it": the same wallet on two networks, and nobody says so.
test('each amount of the wallet says which network it was counted on, and what pays that network beside it', async () => {
  const Beside = (): JSX.Element => <p className="beside">{useCountedOn()}</p>,
    plug = (on: readonly string[], network: string | null): Plug => ({
      ...plugOf(
        wallet({
          now: live({ ...now, network, fuel: '0.5' }),
          permits: live([{ asset: 'USDC', most: '50', needed: '50', for: 'orders' }]),
        }),
      ),
      money: partial<NonNullable<Plug['money']>>({ places: live([{ where: 'wallet', on } as never]) }),
    });
  for (const face of [<GlassFromWallet key="mac" />, <PhoneFromWallet key="phone" />]) {
    const both = (
      <>
        {face}
        <Beside />
      </>
    );
    await show(plug(['TEST One'], 'TEST Two'), both);
    expect(box.textContent).toContain('On TEST Two: $100.00 and 1 ETH, and 0.5 ETH to pay the network');
    // The total has it as a place of its own (`live/money/orders-wallet.ts`), so nothing may say that it doesn't.
    expect(box.textContent).not.toContain('isn’t in the total');
    expect(box.querySelector('.beside')!.textContent).toBe('TEST One');
    // The same network, or one that nobody can name: nothing is said of it.
    await show(plug(['TEST One', 'TEST Two'], 'TEST Two'), both);
    expect(box.textContent).toContain('On TEST Two: $100.00 and 1 ETH');
    expect(box.querySelector('.beside')!.textContent).toBe('');
    await show(plug(['TEST One'], null), both);
    expect(box.textContent).toContain('$100.00 and 1 ETH, and 0.5 ETH to pay the network in it');
  }
  await show(plug(['TEST One'], 'TEST Two'), <PhoneSwap id="ETH" way="buy" from="wallet" at={0} />);
  expect(box.textContent).toContain('$100.00 in your wallet on TEST Two');
  await show(plug(['TEST One'], 'TEST Two'), <GlassSwap id="ETH" way="buy" from="wallet" />);
  expect(box.textContent).toContain('It trades onTEST Two');
});

// Catches: "no dollars in your wallet" to somebody whose dollars lie in that very wallet on another network. They read it as money that is gone.
test('money of the same wallet on a network where nothing can be ordered is named with its place, on both faces', async () => {
  const plug = (dollars: string, on: string, has = '0'): Plug => ({
    ...plugOf(wallet({ now: live({ ...now, have: { USDC: has, ETH: '0' }, network: 'TEST Two' }) })),
    holdings: live([
      { asset: 'USDC', where: 'wallet', amount: dollars } as never,
      { asset: 'USDC', where: 'trading', amount: '900' } as never,
    ]),
    money: partial<NonNullable<Plug['money']>>({ places: live([{ where: 'wallet', on: [on] } as never]) }),
  });
  for (const face of [
    <PhoneSwap key="p" id="ETH" way="buy" from="wallet" at={0} />,
    <GlassSwap key="m" id="ETH" way="buy" from="wallet" />,
  ]) {
    await show(plug('25.74', 'TEST One'), face);
    expect(box.textContent).toContain('$25.74 is on TEST One. Orders from your wallet can only use TEST Two.');
    // Nothing more lies there, or it is the same network.
    await show(plug('25.74', 'TEST One', '100'), face);
    expect(box.textContent).not.toContain('of yours lies on');
    await show(plug('25.74', 'TEST Two'), face);
    expect(box.textContent).not.toContain('of yours lies on');
  }
});

// Catches: a choice that leads nowhere, for a coin the wallet can't trade or while its service is off, and an empty place in Money.
test('the choice stands only where the wallet can trade that coin, and nothing of it stands anywhere without its service', async () => {
  const swap = (id: string) => <PhoneSwap id={id} way="buy" from="wallet" at={0} alone={<i>TEST the form of today</i>} />;
  for (const [it, id] of [
    [undefined, 'ETH'],
    [wallet({ here: live(false) }), 'ETH'],
    [wallet({}), 'SOL'],
  ] as const) {
    await show(plugOf(it), swap(id));
    expect(box.textContent).toBe('TEST the form of today');
  }
  await show(plugOf(wallet({})), swap('ETH'));
  expect(button('From my wallet')?.getAttribute('aria-pressed')).toBe('true');
  // It says where the money is: the card of the wallet beside it counts another network.
  await show(plugOf(wallet({ items: live([order({})]) })), <PhoneFromWallet />);
  expect(box.textContent).toContain('$100.00 and 1 ETH in it');
  await show(
    plugOf(wallet({ here: live(false), items: live([order({})]) })),
    <>
      <PhoneFromWallet />
      <GlassFromWallet />
    </>,
  );
  expect(box.textContent).toBe('');
  await show(
    plugOf(wallet({ items: live([order({}), order({ id: 'o2', state: 'stopped', final: true })]) })),
    <CoinWalletLines coin="ETH" />,
  );
  expect(box.textContent!.match(/Buy ETH for \$50 at \$2,000/g)).toHaveLength(1);
});

// Catches: an amount that is gone because the service answered, or fell silent, while somebody typed (#23713).
test('a sale keeps its form and the typed amount when it becomes known, or stops being known, that the wallet can trade the coin', async () => {
  const sells = cell<Known<WalletNow>>({ is: 'loading' }),
    base = plugOf(wallet({ now: sells })),
    plug: Plug = { ...base, daily: partial<NonNullable<Plug['daily']>>({ ...base.daily, swap: () => ({ problems: [] }) as never }) },
    form = <PhoneSwap id="ETH" way="sell" at={0} alone={<SellForm id="ETH" at={0} />} />,
    field = (): HTMLInputElement => box.querySelector('input[aria-label="You sell"]')!,
    type = (text: string, into = field()): Promise<void> =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(into, text);
        into.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    turns = (to: Known<WalletNow>): Promise<void> => act(async () => sells.set(to)),
    here: Known<WalletNow> = { is: 'known', value: now, at: 0 },
    silent: Known<WalletNow> = { is: 'unknown', why: 'TEST' },
    fresh = async (): Promise<void> => {
      await act(async () => root.render(null));
      await show(plug, form);
    };
  // It answers after the amount.
  await show(plug, form);
  await type('0.5');
  await turns(here);
  expect(field().value).toBe('0.5');
  expect(button('From my wallet')).toBeUndefined();
  // A purchase is one form with or without the choice, so there the choice still comes.
  await turns(silent);
  await act(async () => root.render(null));
  await show(plug, <PhoneSwap id="ETH" way="buy" at={0} />);
  const pays = box.querySelector<HTMLInputElement>('input[aria-label="You pay"]')!;
  await type('20', pays);
  await turns(here);
  expect(box.querySelector('input[aria-label="You pay"]')).toBe(pays);
  expect(pays.value).toBe('20');
  expect(button('From my wallet')).toBeDefined();
  // It answers before the amount: the choice comes, and stays when the service falls silent or no longer trades the coin.
  await turns(silent);
  await fresh();
  await turns(here);
  expect(button('From my wallet')).toBeDefined();
  await type('0.25');
  await turns(silent);
  expect(field().value).toBe('0.25');
  await turns({ is: 'known', value: { ...now, coins: [] }, at: 0 });
  expect(field().value).toBe('0.25');
  // From the wallet: silence keeps the amount and allows no review. Once it is known that the wallet can't trade the coin, that form is gone.
  await turns(here);
  await press('From my wallet');
  await type('0.75');
  expect(button('Review')!.getAttribute('aria-disabled') ?? button('Review')!.disabled).toBe(false);
  await turns(silent);
  expect(field().value).toBe('0.75');
  expect(button('Review')!.getAttribute('aria-disabled') === 'true' || button('Review')!.disabled).toBe(true);
  await turns({ is: 'known', value: { ...now, coins: [] }, at: 0 });
  expect(button('From my wallet')).toBeUndefined();
  expect(field().value).toBe('');
});

// Catches: a person who allows a stop and thinks it is a guarantee, or doesn't know what leaves, what it costs, when it ends or how to end it.
test('before a stop is signed it says what leaves, what comes back at least, what it costs, when it ends and that nothing is promised', async () => {
  await show(plugOf(wallet({ review: async (ask) => reviewed(ask) })), <PhoneSureWallet ask={STOP} at={0} />);
  await vi.waitFor(() => expect(button('Hold to sell')?.getAttribute('aria-disabled')).toBeNull());
  const says = box.textContent!;
  for (const words of [
    'Sell 1 ETH if it falls to $1,800',
    'You allow one sale: 1 ETH from your wallet once the price falls to $1,800.',
    'Not guaranteed. It fills in full or not at all. Nothing sells if the price drops too fast',
    'while the network has no fresh price, or while our service is down',
    'Minimum received$1,746.00',
    'Network feeabout 0.0004 ETH',
    'Network fee, from the tradeKnown at the fill',
    'Expires',
    'Permission for 1 ETH',
    'Cancel any time for a network fee.',
    'Revoke the permission in Money',
    'Wallets show it as WETH',
  ])
    expect(says).toContain(words);
  expect(says).not.toMatch(/solver|slippage|approv|allowance/i);
});

// Catches: "The network takes about $0.15" for a small buy that loses another part to the network inside the trade, and nobody says so.
// And: both on one line, which ran off the edge of a phone.
test('what the network takes out of the trade stands beside what its transactions cost', () => {
  const swap = (side: 'buy' | 'sell', some: Partial<WalletReviewed>): (string | undefined)[] => {
    const rows = Object.fromEntries(
      factsOf(
        reviewed(
          { do: 'now', side, coin: 'ETH', give: '5', opened: 1 },
          {
            least: { asset: side === 'buy' ? 'ETH' : 'USDC', amount: '4' },
            transactions: 1,
            takes: { asset: 'ETH', amount: '0.00005' },
            ...some,
          },
        ),
        '3000',
      ),
    );
    return [rows['Network fee'], rows['Network fee, from the trade']];
  };
  expect(swap('buy', { network: '0.0000166' })).toEqual(['about $0.15, in ETH', 'about $0.05']);
  expect(swap('sell', { network: '0.0501' })).toEqual(['about $0.15, in ETH', 'about $0.06']);
  expect(swap('buy', { network: '0.0000166', transactions: 0, takes: null })).toEqual(['about $0.05, included', undefined]);
  // Nobody can say yet what the trade of one that waits will cost, but that it will is known.
  expect(swap('buy', { network: null })).toEqual(['about $0.15, in ETH', 'Known at the fill']);
  expect(swap('buy', { network: null, transactions: 0, takes: null })).toEqual(['Deducted at the fill', undefined]);
  expect(swap('buy', { network: '0.0000166', takes: null })).toEqual(['Unknown right now', 'about $0.05']);
});

// Catches: "at least 0.0083 ETH" for a weekly $100 that brings four times that, and a price nobody pays (the floor only guards against a broken price).
test('a weekly buy says what protects each time, and never its emergency floor as its price', async () => {
  const ask: WalletAsk = { do: 'repeat', side: 'buy', coin: 'ETH', give: '100', every: 'week', times: 2, opened: 1 },
    r = reviewed(ask, {
      gives: { asset: 'USDC', amount: '200' },
      least: { asset: 'ETH', amount: '0.016666' },
      price: null,
      permits: [],
      each: { gives: '100', within: '0.02', least: '0.008333', times: [Date.now(), SOON] },
    });
  await show(plugOf(wallet({ review: async () => r })), <PhoneSureWallet ask={ask} at={0} />);
  await vi.waitFor(() => expect(box.textContent).toContain('Each timeMarket price, at most 2 % worse'));
  expect(box.textContent).toContain('Minimum if that price is wrong0.008333 ETH each');
  expect(box.textContent).not.toMatch(/Minimum received|At worst|\$12,000/);
});

// Catches: a stop that sells nothing, because the coin has left the wallet, shown as if it simply waited.
test('what can’t trade says so where it stands and on its page, and a missing permission can be given again', async () => {
  const raised = vi.fn(async () => ({ ok: true }) as const),
    stop = order({
      id: 'stop',
      do: 'stop',
      side: 'sell',
      gives: { asset: 'ETH', amount: '1' },
      price: '1800',
      stuck: { is: 'money', has: '0', needs: '1' },
    }),
    // Another one that waits needs 30 of the same dollars, and the person reads what both together come to.
    bare = order({ id: 'bare', stuck: { is: 'permission', has: '0', needs: '50' }, raise: { now: '0', to: '80' } }),
    plug = plugOf(wallet({ items: live([stop, bare]), raise: raised }));
  await show(plug, <PhoneFromWallet />);
  expect(box.textContent).toContain('Not enough ETH for it');
  // Home says it first, and doesn't count it among what comes by itself.
  expect(needs(plug).map((n) => [n.words, n.says, n.page])).toEqual([
    ['Your ETH stop sells nothing now', 'Sell 1 ETH if it falls to $1,800', { k: 'fromwallet', id: 'stop' }],
    ['Your ETH order can’t fill right now', 'Buy ETH for $50 at $2,000', { k: 'fromwallet', id: 'bare' }],
  ]);
  expect(soon(plug).filter((x) => x.page.k === 'fromwallet')).toEqual([]);
  expect(box.textContent).not.toContain('Waits until');
  for (const page of [(id: string) => <PhoneWalletOrder id={id} at={0} />, (id: string) => <GlassWalletOrder id={id} />]) {
    await show(plug, page('stop'));
    expect(box.textContent).toContain('There is no ETH left in your wallet, so this stop sells nothing.');
    await show(plug, page('bare'));
    expect(box.textContent).toContain('Your wallet no longer allows this order. It needs $50.');
    expect(box.textContent).toContain('Raises the permission from $0 to $80');
    await press('Allow $80');
    expect(raised).toHaveBeenLastCalledWith('bare', '80');
  }
});

// Catches: a permission that another app lives on taken away without a word, or one with no way back but "everything".
test('says what another app may still use, and takes it back only by a press that names both figures', async () => {
  const cut = vi.fn(async () => ({ ok: true }) as const),
    some = [
      { asset: 'USDC', most: '600', needed: null, for: 'orders', others: { cut: '100' } },
      { asset: 'ETH', most: '2', needed: null, for: 'orders', others: { cut: '0' } },
      { asset: 'USDC', most: '900', needed: null, for: 'plans', others: { cut: null } },
    ] as const,
    plug = plugOf(wallet({ permits: live(some), cut }));
  for (const face of [<PhoneWalletPlace key="p" />, <GlassWalletPlace key="g" />]) {
    await show(plug, face);
    expect(box.textContent).toContain('Orders here need $100 of it. Another app may use the rest');
    expect(box.textContent).toContain('No order here needs it, but another app might');
    expect(box.textContent).toContain('Another app may use it too');
    expect(box.textContent).toContain('If another app still needs the rest, its orders can no longer fill');
    expect(button('Revoke unused permissions')).toBeUndefined();
    await press('Lower $600 to $100');
    expect(cut).toHaveBeenLastCalledWith(some[0], '100');
    await press('Revoke 2 ETH');
    expect(cut).toHaveBeenLastCalledWith(some[1], '0');
    expect(cut).toHaveBeenCalledTimes(2);
    cut.mockClear();
  }
});

// Catches: "All of it" that leaves a billionth of a coin behind, and then a stop that "holds only 0.0000000023 ETH".
test('all of a coin is all of it, to its last digit, and what is left over isn’t said as an amount', async () => {
  const whole = '3.508516952338913708',
    quote = vi.fn(async (_ask: WalletAsk) => ({ about: '7000', least: '6900' })),
    gave = () => (quote.mock.lastCall?.[0] as { give: string } | undefined)?.give,
    it = wallet({ now: live({ ...now, have: { USDC: '100.004153', ETH: whole } }), quote });
  await show(plugOf(it), <GlassSwap id="ETH" way="sell" from="wallet" />);
  await press('All of it');
  await vi.waitFor(() => expect(gave()).toBe(whole), { timeout: 3000 });
  await press('Half');
  await vi.waitFor(() => expect(gave()).toBe('1.75425847'), { timeout: 3000 });
  const left = (has: string) =>
    plugOf(
      wallet({
        items: live([
          order({ id: 'stop', do: 'stop', side: 'sell', gives: { asset: 'ETH', amount: '1' }, stuck: { is: 'money', has, needs: '1' } }),
        ]),
      }),
    );
  await show(left('0.000000002338913708'), <GlassWalletOrder id="stop" />);
  expect(box.textContent).toContain('There is no ETH left in your wallet, so this stop sells nothing.');
  await show(left('0.01'), <GlassWalletOrder id="stop" />);
  expect(box.textContent).toContain('Your wallet holds only 0.01 ETH');
});

// Catches: "All of them together $100" on a weekly buy that was stopped after its first $25, and no hour for one that comes in ten minutes.
test('a repeated buy says when its next one comes, and once it is over what it really took', async () => {
  const weekly = (some: Partial<WalletOrder>) =>
    plugOf(
      wallet({
        items: live([order({ id: 'w', do: 'repeat', price: null, least: null, gives: { asset: 'USDC', amount: '100' }, ...some })]),
      }),
    );
  for (const face of [<PhoneWalletOrder key="p" id="w" at={0} />, <GlassWalletOrder key="g" id="w" />]) {
    await show(weekly({ state: 'runs', times: { done: 1, all: 4, next: SOON, gives: '25' } }), face);
    expect(box.textContent).toContain('Total$100');
    expect(box.textContent).toMatch(/Next.{3,20}\d\d:\d\d/);
    await show(weekly({ state: 'stopped', final: true, times: { done: 1, all: 4, next: null, gives: '25' } }), face);
    expect(box.textContent).toContain('Paid$25, 1 of 4 times');
    expect(box.textContent).not.toContain('$100');
  }
});

// Catches: a second fee for the same end, because nothing on the page changes between the press and the block that has it.
test('what was ended says that it went out until the list has it, and can’t be pressed again', async () => {
  for (const face of [<PhoneWalletOrder key="p" id="w" at={0} />, <GlassWalletOrder key="g" id="w" />]) {
    const ends = vi.fn(async () => ({ ok: true }) as const),
      on = order({ id: 'w', state: 'stopping', may: ['rule out'], stopping: 'transaction' }),
      at = (x: WalletOrder) => plugOf(wallet({ items: live([x]), act: ends }));
    await show(at(on), face);
    await press('Cancel it on');
    expect(button('Cancel it on')!.disabled).toBe(true);
    expect(box.textContent).toContain('Sent. Waiting for the network');
    await press('Cancel it on');
    expect(ends).toHaveBeenCalledTimes(1);
    await show(at({ ...on, may: [] }), face);
    expect(box.textContent).not.toContain('Sent. Waiting for the network');
  }
});

// Catches: “waits”, and a second press for a second fee, right after it was said that it is stopped.
test('what was stopped can’t be stopped again, also when its permission may still be there', async () => {
  for (const face of [<PhoneWalletOrder key="p" id="w" at={0} />, <GlassWalletOrder key="g" id="w" />]) {
    const ends = vi.fn(async () => ({ ok: true, words: 'It is stopped. TEST permission' }) as const),
      x = order({ id: 'w', do: 'stop', side: 'sell', stopping: 'transaction' });
    await show(plugOf(wallet({ items: live([x]), act: ends })), face);
    expect(box.textContent).toContain('The second revokes its permission');
    await press('Cancel order');
    expect(box.textContent).toContain('TEST permission');
    expect(button('Cancel order')!.disabled).toBe(true);
    await press('Cancel order');
    expect(ends).toHaveBeenCalledTimes(1);
  }
});

// Catches: “Ordered today” over “Nothing was ordered”, and no way to the permission right after the order that it was for was put away.
test('one that isn’t finished was begun, and once it is put away the way to its permission stays', async () => {
  for (const face of [<PhoneWalletOrder key="p" id="w" at={0} />, <GlassWalletOrder key="g" id="w" />]) {
    const allows = () => [...box.querySelectorAll('button')].some((x) => /Wallet permissions/.test(x.textContent ?? ''));
    await show(plugOf(wallet({ items: live([order({ id: 'w', state: 'half way', may: ['go on', 'drop'] })]) })), face);
    expect(box.textContent).toContain('Started');
    expect(box.textContent).not.toContain('Placed');
    expect(allows()).toBe(true);
    await show(plugOf(wallet({ items: live([]) })), face);
    expect(box.textContent).toContain('This order is no longer here.');
    expect(allows()).toBe(true);
    await show(plugOf(wallet({ items: live([order({ id: 'w' })]) })), face);
    expect(box.textContent).toContain('Placed');
    // Gone on with afresh, it has another number, and the page that is open stays with it.
    await show(plugOf(wallet({ items: live([order({ id: 'new', was: 'w' }), order({ id: 'other', coin: 'BTC' })]) })), face);
    expect(box.textContent).toContain('Placed');
    expect(box.textContent).not.toContain('This order is no longer here.');
  }
});

// Catches: only “This isn’t here any more” after a press that took the order out of the list, so they order again what can still arrive (#21570).
test('what a press said stays on the page once the order has left the list, until that order arrives after all', async () => {
  const COMES = 'TEST It is put away. It can still arrive.',
    ELSEWHERE = 'TEST You put this away somewhere else.';
  for (const page of [() => <PhoneWalletOrder id="w" at={0} />, () => <GlassWalletOrder id="w" />]) {
    for (const [what, says, answer] of [
      ['drop', COMES, { ok: true, words: COMES }],
      ['go on', ELSEWHERE, { refused: 'next.put_away', words: ELSEWHERE }],
    ] as const) {
      const items = cell<readonly WalletOrder[]>({ is: 'known', value: [order({ id: 'w', state: 'half way', may: [what] })], at: 1 }),
        turn = (value: readonly WalletOrder[]) => items.set({ is: 'known', value, at: 2 });
      let hears: () => void = () => undefined;
      const does = vi.fn(async () => {
        // It leaves the list at the press, and the service answers after that.
        turn([]);
        await new Promise<void>((go) => (hears = go));
        return answer;
      });
      await show(plugOf(wallet({ items, act: does })), page());
      await (what === 'drop' ? press('Discard') : hold('Hold to continue'));
      await vi.waitFor(() => expect(does).toHaveBeenCalledWith('w', what), 5000);
      await act(async () => void window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, pointerId: 1 })));
      await vi.waitFor(() => expect(box.textContent).toContain('This order is no longer here.'));
      expect(box.textContent).not.toContain(says);
      await act(async () => hears());
      expect(box.textContent).toContain('This order is no longer here.');
      expect([...box.querySelectorAll('[role=alert],[role=status]')].map((x) => x.textContent)).toContain(says);
      if (what === 'drop') {
        await act(async () => turn([order({ id: 'w', state: 'runs' })]));
        expect(button('Cancel order')).toBeDefined();
        expect(box.textContent).not.toContain(says);
      }
      await show(plugOf(wallet({})), <p />);
    }
  }
});

// Catches: “Stopped” over an order that nobody stopped: it was turned down after it was signed, and somebody who has it could still trade it.
test('one that was turned down says so, also while it could still trade', async () => {
  for (const face of [<PhoneWalletOrder key="p" id="w" at={0} />, <GlassWalletOrder key="g" id="w" />]) {
    const at = (some: Partial<WalletOrder>) =>
      plugOf(wallet({ items: live([order({ id: 'w', state: 'stopping', may: ['rule out'], stopping: 'transaction', ...some })]) }));
    await show(at({ turnedDown: true }), face);
    expect(box.querySelector('.fw-state')!.textContent).toBe('Rejected, could still fill');
    expect(button('Cancel it on')).toBeDefined();
    await show(at({}), face);
    expect(box.querySelector('.fw-state')!.textContent).toBe('Cancelled, could still fill');
  }
});

// Catches: a weekly buy that is gone after money was brought home, and nobody had said so before the press.
test('bringing money back names every order that ends with it, and no other', async () => {
  const weekly = order({ id: 'w', do: 'repeat', state: 'runs', price: null, times: { done: 1, all: 4, next: SOON, gives: '50' } }),
    stop = order({ id: 's', do: 'stop', side: 'sell', gives: { asset: 'ETH', amount: '1' }, price: '1800' });
  for (const face of [<PhoneWalletPlace key="p" />, <GlassWalletPlace key="g" />]) {
    const at = (ends?: readonly string[]) =>
        plugOf(wallet({ items: live([weekly, stop]), aside: live([{ asset: 'USDC', amount: '50', ...(ends ? { ends } : {}) }]) })),
      named = () => box.querySelector('.fw-ends')?.textContent ?? '';
    await show(at(['w']), face);
    expect(named()).toContain('cancels this order for good');
    expect(named()).toContain('Buy ETH for $50, 4 times');
    expect(named()).not.toContain('if it falls');
    await show(at(['w', 's']), face);
    expect(named()).toContain('cancels these 2 orders for good');
    expect(named()).toContain('if it falls to $1,800');
    // One that this page can't show is still counted: it ends all the same.
    await show(at(['w', 'elsewhere']), face);
    expect(named()).toContain('cancels these 2 orders for good');
    expect(named()).toContain('One of them can’t be shown here');
    await show(at(), face);
    expect(named()).toBe('');
  }
});

// Catches: a button that says "Saved" and saved nothing.
test('the way home is saved as a file, and when it can’t be made it says why', async () => {
  const saved: { name: string; text: string }[] = [],
    made: Blob[] = [];
  URL.createObjectURL = (it) => `blob:${made.push(it as Blob)}`;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, text: this.href });
  });
  const waits = { items: live([order({})]) },
    file = { name: 'way-home.txt', type: 'text/plain', text: 'TEST 1. End every order' };
  for (const face of [<PhoneWalletPlace key="p" />, <GlassWalletPlace key="g" />]) {
    await show(plugOf(wallet({ ...waits, wayHome: async () => file })), face);
    expect(box.textContent).toContain('without us');
    await press('Save the recovery file');
    expect(button('Saved')).toBeDefined();
    expect([saved.at(-1)?.name, await made.at(-1)?.text()]).toEqual([file.name, file.text]);
    await show(plugOf(wallet({})), <p />);
    await show(plugOf(wallet({ ...waits, wayHome: async () => ({ refused: 'next.no_wallet', words: 'Open your wallet first.' }) })), face);
    await press('Save the recovery file');
    expect(button('Open your wallet first.')).toBeDefined();
  }
  expect(saved).toHaveLength(2);
  vi.restoreAllMocks();
});

// Catches: “No open orders or permissions” where nobody could read what it allows.
test('a wallet that can’t be read is never said to allow nothing', async () => {
  for (const face of [<PhoneWalletPlace key="p" />, <GlassWalletPlace key="g" />]) {
    await show(plugOf(wallet({ permits: nothing })), face);
    expect(box.textContent).toContain('Can’t be read right now');
    expect(box.textContent).not.toContain('allows nothing');
    await show(plugOf(wallet({})), face);
    expect(box.textContent).toContain('No open orders or permissions');
  }
});

// Catches: "Permission for $500" before a $200 order without a word about the other $300, and a promise that a stop trades again once it is allowed.
test('a permission says when it covers other orders too, and what taking everything away ends for good', async () => {
  const ask: WalletAsk = { do: 'at price', side: 'buy', coin: 'ETH', give: '200', price: '2400', days: 30, opened: 1 };
  for (const [most, others] of [
    ['500', true],
    ['200', false],
  ] as const) {
    const r = reviewed(ask, { gives: { asset: 'USDC', amount: '200' }, permits: [{ asset: 'USDC', most, needed: null, for: 'orders' }] });
    await show(plugOf(wallet({ review: async () => r })), <PhoneSureWallet key={most} ask={ask} at={0} />);
    await vi.waitFor(() => expect(box.textContent).toContain(`Permission for $${most}`));
    expect(box.textContent!.includes('your other open ones')).toBe(others);
  }
  // Where another app was allowed some of it before, nobody says that all of it is only for orders from here.
  const shared = reviewed(ask, {
    gives: { asset: 'USDC', amount: '200' },
    permits: [{ asset: 'USDC', most: '700', before: '500', needed: null, for: 'orders' }],
  });
  await show(plugOf(wallet({ review: async () => shared })), <PhoneSureWallet key="shared" ask={ask} at={0} />);
  await vi.waitFor(() => expect(box.textContent).toContain('already allows $500, which another app may use too'));
  expect(box.textContent).not.toContain('only for orders you confirmed');
  for (const face of [<PhoneWalletPlace key="p" />, <GlassWalletPlace key="g" />]) {
    await show(plugOf(wallet({ permits: live([{ asset: 'ETH', most: '1', needed: '1', for: 'plans' }]) })), face);
    expect(box.textContent).toContain('stops must be set again');
  }
});

// Catches: two orders out of one press, and a second press while nobody knows what became of the first.
test('one press sends one order, also when it is pressed twice and when its answer is lost', async () => {
  const answers: ((o: WalletOutcome) => void)[] = [],
    send = vi.fn(() => new Promise<WalletOutcome>((ok) => answers.push(ok))),
    done = vi.fn(),
    review = async (ask: WalletAsk) => reviewed(ask);
  function Press(): JSX.Element {
    const s = useSureWallet(STOP, done);
    return (
      <button type="button" onClick={s.go}>
        {s.ready && s.state === 'read' ? 'ready' : s.state}
      </button>
    );
  }
  await show(plugOf(wallet({ review, send })), <Press />);
  await vi.waitFor(() => expect(button('ready')).toBeTruthy());
  await act(async () => (button('ready')!.click(), button('ready')!.click()));
  expect(send).toHaveBeenCalledTimes(1);
  await act(async () => answers[0]!({ result: 'unanswered', item: 'o1', words: 'TEST nobody knows' }));
  await press('sent');
  expect([send.mock.calls.length, done.mock.calls]).toEqual([1, [['o1']]]);
});

// Catches: "sending" for good, or "Not ordered", over an order whose press ended without an answer.
test.each([
  ['the phone', () => <PhoneSureWallet ask={STOP} at={0} />],
  ['the Mac', () => <SureWallet ask={STOP} back={() => undefined} />],
] as const)('a press that ends without an answer says so on %s, and never that nothing was ordered', async (_face, sure) => {
  const send = vi.fn(() => Promise.reject(new Error('TEST')));
  await show(plugOf(wallet({ review: async (ask) => reviewed(ask), send })), sure());
  await vi.waitFor(() => expect(button('Hold to sell')?.getAttribute('aria-disabled')).toBeNull());
  await hold('Hold to sell');
  await vi.waitFor(() => expect(box.textContent).toContain('No response yet.'), 5000);
  expect(send).toHaveBeenCalledTimes(1);
  expect(box.textContent).toContain('It may already be placed');
  expect(box.textContent).not.toContain('Not ordered');
  await act(async () => void window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, pointerId: 1 })));
});

// Catches: the same order placed a second time, because nobody said that the first one still has no answer.
// Catches: "sending" for good over an order whose press ended without an answer.
test('a press that ends without an answer says so, and nothing opens as if it were ordered', async () => {
  const send = vi.fn(() => Promise.reject(new Error('TEST'))),
    done = vi.fn();
  const Press = (): JSX.Element => {
    const s = useSureWallet(STOP, done);
    return (
      <button onClick={s.go}>
        {s.state} {s.no}
      </button>
    );
  };
  await show(plugOf(wallet({ review: async (ask) => reviewed(ask), send })), <Press />);
  await act(async () => box.querySelector('button')!.click());
  expect(send).toHaveBeenCalledTimes(1);
  expect(box.textContent).toBe('read No response yet. It may already be placed, so check your orders before you place it again.');
  expect(done).not.toHaveBeenCalled();
});

test('the same order from before that is still open comes first, and going on is a press of its own', async () => {
  const send = vi.fn(async (): Promise<WalletOutcome> => ({ result: 'accepted', item: 'o9' })),
    review = async (ask: WalletAsk) => reviewed(ask, { open: [order({ state: 'unsure' })] });
  await show(plugOf(wallet({ review, send })), <PhoneSureWallet ask={STOP} at={0} />);
  await vi.waitFor(() => expect(box.textContent).toContain('is unconfirmed. It may still fill until'));
  expect(button('Hold to sell')).toBeUndefined();
  await press('Check it');
  expect(opened).toEqual([{ k: 'fromwallet', id: 'o1' }]);
  await press('Place it again anyway');
  expect(button('Hold to sell')).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  // Once it went out its page says which coin it was for, so that the filled form under it goes and can't be sent a second time.
  await hold('Hold to sell');
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1), 5000);
  // The page changes only once the hand has left.
  await act(async () => void window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, pointerId: 1 })));
  await vi.waitFor(() => expect(opened.at(-1)).toEqual({ k: 'fromwallet', id: 'o9', sent: 'ETH' }), 5000);
});

// Catches: a second weekly buy, because the first came through meanwhile and nothing said so before the press.
test('the same weekly buy that goes on already is named before a second one can be held', async () => {
  const twin = order({ do: 'repeat', state: 'runs', at: null, times: { done: 0, all: 12, next: SOON, gives: '40' } }),
    WEEKLY: WalletAsk = { do: 'repeat', side: 'buy', coin: 'ETH', give: '40', every: 'week', times: 12, opened: 1 };
  await show(plugOf(wallet({ review: async (ask) => reviewed(ask, { open: [twin] }) })), <PhoneSureWallet ask={WEEKLY} at={0} />);
  await vi.waitFor(() => expect(box.textContent).toContain('“Buy ETH for $40, 12 times” is already open. This would be a second one.'));
  expect(button('Hold to buy')).toBeUndefined();
});

// Catches: "nothing was signed" beside figures, permissions and a hold that look as if it could still go.
test.each([
  ['the phone', () => <PhoneSureWallet ask={STOP} at={0} />],
  ['the Mac', () => <SureWallet ask={STOP} back={() => undefined} />],
] as const)('a refusal is the whole answer on %s: its words, and a way to look again', async (_face, sure) => {
  const NO = 'TEST This would do more with your coins than you were shown. Nothing was signed.',
    send = vi.fn(async (): Promise<WalletOutcome> => ({ result: 'refused', code: 'next.order_differs', words: NO })),
    says = (): string[] =>
      [...box.querySelectorAll('button')].map((b) => (b.textContent ?? '').replace(/Enter$/, '')).filter((w) => w !== 'Change it');
  /** A button that takes the place of the hold waits until its words were seen. */
  const lookAgain = (): Promise<void> =>
    vi.waitFor(async () => {
      if (box.textContent!.includes(NO)) await press('Look at it again');
      expect(box.textContent).not.toContain(NO);
    }, 5000);
  let answer: WalletReviewed | { refused: string; words: string } = { refused: 'next.order_differs', words: NO };
  await show(plugOf(wallet({ review: async () => answer, send })), sure());
  await vi.waitFor(() => expect(box.textContent).toContain(NO));
  expect(says()).toEqual(['Look at it again']);
  answer = reviewed(STOP);
  await lookAgain();
  await vi.waitFor(() => expect(button('Hold to sell')?.getAttribute('aria-disabled')).toBeNull());
  await hold('Hold to sell');
  await vi.waitFor(() => expect(box.textContent).toContain(NO), 5000);
  expect(send).toHaveBeenCalledTimes(1);
  expect(says()).toEqual(['Look at it again']);
  expect(box.textContent).not.toContain('Your wallet asks');
  await lookAgain();
  await vi.waitFor(() => expect(button('Hold to sell')).toBeTruthy());
  expect(box.textContent).not.toContain(NO);
});

// Catches: "try it again" while the first one may have gone through, and an order that nobody can be sure of told as done.
test.each([
  ['the phone', (id: string) => <PhoneWalletOrder id={id} at={0} />],
  ['the Mac', (id: string) => <GlassWalletOrder id={id} />],
] as const)('an order without an answer says so on %s, and only one that never arrived offers trying again', async (_face, page) => {
  const items = live([
    order({ id: 'lost', state: 'unsure', may: [] }),
    order({ id: 'gone', state: 'not there', may: ['go on', 'rule out'] }),
    order({ id: 'fresh', state: 'traded', got: { asset: 'ETH', amount: '0.025' }, may: [] }),
  ]);
  await show(plugOf(wallet({ items })), page('lost'));
  expect(box.textContent).toContain('Unconfirmed');
  expect(box.textContent).toContain('Don’t place it again');
  expect(button('Hold to retry')).toBeUndefined();
  await show(plugOf(wallet({ items })), page('gone'));
  expect(box.textContent).toContain('Retrying sends the same order, so it can’t fill twice.');
  expect(button('Hold to retry')).toBeTruthy();
  await show(plugOf(wallet({ items })), page('fresh'));
  expect(box.textContent).toContain('Filled, not final yet');
});

// Catches: a weekly buy whose sum over all its times nobody was told, on the Mac's form.
test('the form on the Mac says what all of a weekly buy take together, and reviews nothing before there is an amount', async () => {
  await show(plugOf(wallet({})), <GlassSwap id="ETH" way="buy" from="wallet" />);
  expect(button('Enter an amount')?.getAttribute('aria-disabled') ?? String(button('Enter an amount')?.disabled)).toBe('true');
  await show(plugOf(wallet({})), <GlassSwap key="with" id="ETH" way="buy" from="wallet" amount="25" />);
  await press('Recurring');
  expect(box.textContent).toContain('$300');
});
