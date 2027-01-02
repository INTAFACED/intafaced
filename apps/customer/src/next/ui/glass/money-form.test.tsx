// @vitest-environment happy-dom
/** The Mac's money room: the review of a withdrawal, the card that follows it, what the form begins with, and a month. TEST figures. */
import { readFileSync } from 'node:fs';
import { act, useContext, type ContextType, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { add, cmp, isDec } from '../../base/dec.ts';
import { activityOf, rowsOf } from '../../live/money/activity.ts';
import { written } from '../../live/money/cents.ts';
import { hash, none, passed, price } from '../../live/money/month.testkit.ts';
import { movedOf, namedIn } from '../../live/money/moved.ts';
import type { Account, Dec, Holding, Known, Live, Plug, Who } from '../../plug.ts';
import type { Activity, Gap, Line, Money, MoneyDraft, MoneyPreview, MoneyReviewed, Move, Place, Statement, Way } from '../../plug/money.ts';
import type { SavingsPart } from '../../plug/rooms/savings.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { SEEN } from '../columns/meant.ts';
import { MoveIs } from '../columns/money.tsx';
import { Form, MoveCard, Review, part, planOf, sliderAmount, type Till } from './money-form.tsx';
import { Dock } from '../phone/dock.tsx';
import { Opens } from '../phone/opens.ts';
import { Commands, useDeskReader } from '../desk/Commands.tsx';
import { Engine, Shell } from '../desk/core.tsx';
import { SendForm } from '../phone/forms.tsx';
import { PhoneSureMoney } from '../phone/sure.tsx';
import { Line as Moment } from '../sheet/moment.ts';
import { Palette, useCommand } from './palette.tsx';
import { sign } from './signs.ts';
import { Lately, Months } from './money-lately.tsx';
import { MoneyRoom } from './money.tsx';
import { MoneyIn } from './stage-money.tsx';
import type { RoomProps } from './stage.tsx';
import type { Page } from '../columns/trail.ts';

// The picture is drawn on a canvas, and nothing here is about it.
vi.mock('./money-picture.tsx', () => ({ CENT: 0.01, Picture: ({ children }: { children?: unknown }) => children }));

// The desk's Search stands over its charts, and nothing here is about them.
vi.mock('../desk/ChartPreview', () => ({ ChartPreview: () => null, usePreviewMarket: () => null }));
vi.mock('../desk/boxes/Boxes', () => {
  const desk = { desks: { all: [] }, desk: { boxes: {}, tree: null }, undo: null, redo: null };
  return { parts: [], useBench: () => ({ store: {}, hand: {} }), useDesk: () => desk };
});
vi.mock('../desk/boxes/desks', () => ({ charts: () => [], COUNTS: [] }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now = { is: 'known', value, at: 0 } as const;
    return { read: () => now, watch: () => () => undefined };
  };

const signedIn = live(partial<Who>({ as: 'person' }));

// Catches: a big "$25.00" over the review while it is sent, of which "$24.00" then arrives (seen on the Mac, 25 Dec 2026); and a review or a
// card that rounds what was typed, so that "$25.01" is confirmed and $25.005 leaves; the same on the phone's page of it, the line that is left and the badges (#18159).
test.each([
  ['25', '24', '$25.00', '$24.00'],
  ['1025.005', '1024.005', '$1,025.005', '$1,024.005'],
])(
  'the figure over the review of a withdrawal of %s is the one its card goes on with, to the last digit',
  async (amount, arrives, leaves, figures) => {
    vi.useFakeTimers();
    const sums = { amount, fee: '1', arrives },
      preview = partial<MoneyPreview>({ ...sums, problems: [], takes: 10, from: null, to: null, risk: null }),
      move = partial<Move>({
        ...sums,
        id: 'm',
        kind: 'withdraw',
        asset: 'USDC',
        from: { where: 'trading' },
        to: { where: 'wallet' },
        startedAt: 0,
        endedAt: null,
        state: 'moving',
        now: { where: 'trading', words: 'Requested from the exchange.' },
        steps: [],
        needs: null,
      }),
      just = live(move),
      line = partial<Line>({
        id: 'l',
        what: 'transfer',
        words: 'USDC to your wallet',
        amount: arrives,
        state: 'done',
        at: 0,
        asset: 'USDC',
        more: null,
      }),
      money = partial<Money>({
        preview: () => preview,
        activity: () =>
          Object.assign(
            live(partial<Activity>({ lines: [line], sums: partial<Activity['sums']>({ in: '0', out: '0', fees: '0', lines: 1 }) })),
            {
              older: async () => false,
            },
          ),
        moves: live([move]),
        move: () => just,
        people: live([]),
        gaps: live([]),
        review: async () => partial<MoneyReviewed>({ id: 'm', until: Date.now() + 60_000, preview, words: 'TEST', steps: [], must: [] }),
      }),
      plug = partial<Plug>({ who: signedIn, money, markets: live([]), holdings: live([]) }),
      box = document.createElement('div'),
      root = createRoot(box),
      draft: MoneyDraft = { do: 'move', asset: 'USDC', amount, from: 'trading', to: 'wallet' };
    const figure = async (page: JSX.Element): Promise<string | null | undefined> => {
      act(() => root.render(<HouseIs.Provider value={partial<House>({ plug })}>{page}</HouseIs.Provider>));
      // the engine is asked a moment after the page opened
      await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
      return box.querySelector('.m-sum')?.textContent;
    };
    expect(await figure(<Review draft={draft} />)).toBe(figures);
    expect(box.textContent).toContain(`Leaves${leaves}`);
    expect(box.textContent).toContain(`Arrives${figures}`);
    expect(box.textContent).toContain(`Hold to withdraw ${leaves}`);
    expect(await figure(<MoveCard id="m" />)).toBe(figures);
    expect(box.textContent).toContain(`${leaves}Fee$1.00Arrives${figures}`);
    // the phone's page of the same move
    await figure(<MoveIs id="m" />);
    expect(box.textContent).toContain(`Leaves${leaves}Fee$1.00Arrives${figures}`);
    // what stands on the two places while it is typed, before any review
    expect(planOf(plug, partial<Till>({ mode: 'move' }), draft)).toMatchObject({ leaves, lands: figures });
    // and the line that is left of it
    await figure(<Lately />);
    expect(box.querySelector('.l-list .n')?.textContent).toBe(figures);
    act(() => root.unmount());
    vi.useRealTimers();
  },
);

const wallet = (read: Place['read'], value = '0'): readonly Place[] => [
    partial<Place>({ where: 'wallet', read, value, mayLeave: value, stuck: [], at: 0 }),
  ],
  unread: readonly Gap[] = [
    partial<Gap>({
      id: 'wallet-Base',
      where: 'wallet',
      words: '9 coins on Base couldn’t be read',
      asset: null,
      coins: ['USDC', 'ETH'],
      amount: null,
    }),
  ];

// Catches: "Move" turning into "Add money" by itself because a wallet that couldn't be read counted as an empty one, also after the person chose "Move".
// Catches: Add showing only the wallet while the list of outside routes hasn't answered (#17392).
test('adding money distinguishes a slow route list, an unreadable list and no route', () => {
  const box = document.createElement('div'),
    root = createRoot(box);
  const show = (ways: Money['ways']) => {
    const plug = partial<Plug>({ who: signedIn, money: partial<Money>({ ways }), holdings: live([]), account: live({}) as never });
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Form t={partial<Till>({ mode: 'add' })} set={() => {}} />
        </HouseIs.Provider>,
      ),
    );
    return box.textContent;
  };
  try {
    expect(show({ read: () => ({ is: 'loading' }), watch: () => () => {} })).toMatch(/Reading the ways to add money/);
    const unread = { is: 'unknown', why: 'unavailable' } as const;
    expect(show({ read: () => unread, watch: () => () => {} })).toMatch(/can’t be read/);
    const old = { is: 'old', value: [], at: 1 } as const;
    expect(show({ read: () => old, watch: () => () => {} })).toMatch(/Checking the ways to add money/);
    expect(show(live([]))).toMatch(/No deposit method is available/);
  } finally {
    act(() => root.unmount());
  }
});

test('only a wallet that was read and holds nothing begins with adding money, and never under a hand', () => {
  const box = document.createElement('div');
  let root = createRoot(box);
  /** Which of "Move", "Send" and "Add money" is pressed in the room. */
  const show = (places: readonly Place[], gaps: readonly Gap[] = []): string | null | undefined => {
    const money = partial<Money>({
        ways: live([]),
        moves: live([]),
        people: live([]),
        statements: live([]),
        years: live([]),
        activity: () =>
          Object.assign(live(partial<Activity>({ lines: [], sums: partial<Activity['sums']>({ in: '0', out: '0', fees: '0' }) })), {
            older: async () => false,
          }),
        places: live(places),
        gaps: live(gaps),
      }),
      plug = partial<Plug>({
        who: signedIn,
        money,
        markets: live([]),
        holdings: live([]),
        account: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
        positions: live([]),
      });
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <MoneyRoom {...partial<RoomProps>({ trail: [] })} />
        </HouseIs.Provider>,
      ),
    );
    return chosen()?.textContent;
  };
  const chosen = (): Element | null =>
    box.querySelector('.m-hand [aria-pressed="true"], .m-hand [aria-selected="true"], .m-hand [aria-checked="true"]');
  const anew = (): void => {
    act(() => root.unmount());
    root = createRoot(box);
  };
  expect(show(wallet('unknown'), unread)).toBe('Move');
  // and nowhere in the room is there a sum of what nobody read, as "Dollars in your wallet $0.00" was
  expect(box.textContent).toContain('Dollars in your walletNot read');
  expect(box.textContent).not.toContain('$0.00');
  // one of its networks answered, and another one didn't
  expect(show(wallet('known'), unread)).toBe('Move');
  expect(show(wallet('known'))).toBe('Add money');

  anew();
  expect(show(wallet('unknown'), unread)).toBe('Move');
  act(() => chosen()?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(show(wallet('known'))).toBe('Move');

  anew();
  expect(show(wallet('known', '12'))).toBe('Move');
  const share = (): string | null | undefined => box.querySelector('.m-keys small')?.textContent;
  expect(share()).toContain('100.0%, can leave');
  const over = (): string | null | undefined => box.querySelector('.m-all h2')?.textContent;
  expect(over()).toBe('Everything you have');
  // Catches: "100.0%, can leave" beside the wallet while another place can't be read (seen on the Mac, 25 Dec 2026)
  show(wallet('known', '12'), unread);
  expect(box.querySelector('.m-keys b')?.textContent).toBe('$12.00');
  expect(share()).not.toContain('%');
  expect(over()).toBe('What could be read');
  expect(show(wallet('known'))).toBe('Move');
  act(() => root.unmount());
});

// Catches: a pasted recipient left unselected or impossible to edit again. Opening Send with a recipient skips the input entirely.
test('pasting a complete address moves Send to Amount and the stranger can still be edited', async () => {
  const address = '0x52908400098527886E0F7030069857D2E4169EE7',
    activity = Object.assign(live(partial<Activity>({ lines: [] })), { older: async () => false }),
    money = partial<Money>({ ways: live([]), people: live([]), moves: live([]), gaps: live([]), activity: () => activity }),
    plug = partial<Plug>({
      who: signedIn,
      money,
      markets: live([]),
      holdings: live([]),
      positions: live([]),
      account: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    to = () => box.querySelector<HTMLInputElement>('input[placeholder="0x…"]'),
    paste = (value: string) =>
      act(() => {
        const input = to()!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
      });
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <MoneyIn trail={[{ k: 'people' }]} />
        </HouseIs.Provider>,
      ),
    );
    // Pasted before a field was touched: a whole address is who gets it, anything else is nothing.
    const drop = (text: string) =>
      act(() => {
        const e = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: { getData: () => text } });
        (document.activeElement ?? document.body).dispatchEvent(e);
      });
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    drop(address.slice(0, -1));
    expect(to()).not.toBeNull();
    drop(` ${address} `);
    expect(to()).toBeNull();
    act(() => box.querySelector<HTMLButtonElement>('.m-whom button')!.click());
    expect(to()?.value).toBe(address);
    act(() => to()!.focus());
    paste(`${address.slice(0, -1)}g`);
    expect(document.activeElement).toBe(to());
    paste(`  ${address}  `);
    expect(to()).toBeNull();
    await act(() => new Promise<void>((done) => void requestAnimationFrame(() => done())));
    expect(document.activeElement).toBe(box.querySelector('.m-amount input'));
    act(() => box.querySelector<HTMLButtonElement>('.m-whom button')!.click());
    expect(to()?.value).toBe(address);
    expect(document.activeElement).toBe(to());
    paste(address.slice(0, -1));
    expect(to()?.value).toBe(address.slice(0, -1));
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: ⇧W opening Send with the cursor nowhere, so that typing went nowhere (#22563), also where the people are read only after that.
test.each([
  ['the room', () => <MoneyRoom {...partial<RoomProps>({ trail: [{ k: 'people' }] })} />],
  ['the sheet', () => <MoneyIn trail={[{ k: 'people' }]} />],
])('Send opens in %s with the cursor in To, and in Amount once saved people stand there', async (_, page) => {
  type People = ReturnType<Money['people']['read']>;
  const heard = new Set<() => void>(),
    frame = () => act(() => new Promise<void>((done) => void requestAnimationFrame(() => done())));
  let now: People = { is: 'known', value: [], at: 0 };
  const activity = Object.assign(
      live(partial<Activity>({ lines: [], sums: partial<Activity['sums']>({ in: '0', out: '0', fees: '0' }) })),
      {
        older: async () => false,
      },
    ),
    money = partial<Money>({
      ways: live([]),
      moves: live([]),
      gaps: live([]),
      places: live([]),
      statements: live([]),
      years: live([]),
      activity: () => activity,
      people: { read: () => now, watch: (tell) => (heard.add(tell), () => heard.delete(tell)) },
    }),
    plug = partial<Plug>({
      who: signedIn,
      money,
      markets: live([]),
      holdings: live([]),
      positions: live([]),
      account: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  try {
    act(() => root.render(<HouseIs.Provider value={partial<House>({ plug })}>{page()}</HouseIs.Provider>));
    await frame();
    const to = box.querySelector('input[placeholder="0x…"]');
    expect(to).not.toBeNull();
    expect(document.activeElement).toBe(to);
    now = {
      is: 'known',
      at: 1,
      value: [
        partial<Extract<People, { is: 'known' }>['value'][number]>({ id: 'p', address: `0x${'5'.repeat(40)}`, name: 'Ana', times: 1 }),
      ],
    };
    act(() => heard.forEach((tell) => tell()));
    await frame();
    expect(box.querySelector('input[placeholder="0x…"]')).toBeNull();
    expect(document.activeElement).toBe(box.querySelector('.m-amount input'));
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: a withdrawal that knows only the person's own wallet, so that whoever wants their dollars somewhere else searches for it; and one to an
// address that leaves from the wallet, or keeps the address when its person goes back to their own wallet.
test('whoever presses Withdraw finds both ways out, and to an address it leaves trading', async () => {
  const to = '0x52908400098527886E0F7030069857D2E4169EE7',
    way = partial<Way>({
      asset: 'USDC',
      network: 'Test',
      off: null,
      needs: [],
      dangers: [],
      feeWords: 'TEST',
      fee: '1',
      takes: 10,
      legs: 1,
    }),
    wallet: Way = { ...way, id: 'wallet', from: 'trading', to: 'wallet', most: '100' },
    straight: Way = { ...way, id: 'straight', from: 'trading', to: 'somebody', most: '99' },
    own: Way = { ...way, id: 'own', from: 'wallet', to: 'somebody', most: '20', fee: '0' },
    none = Object.assign(live(partial<Activity>({ lines: [] })), { older: async () => false }),
    opened = vi.fn(),
    box = document.body.appendChild(document.createElement('div'));
  /** Opens another page in the form that stands there. */
  let turn: (page: Page) => void = () => {};
  const show = (ways: readonly Way[], first: Page = { k: 'shift', from: 'trading', to: 'wallet', amount: '50' }) => {
    const root = createRoot(box),
      plug = partial<Plug>({
        who: signedIn,
        money: partial<Money>({
          ways: live(ways),
          people: live([]),
          gaps: live([]),
          places: live([]),
          moves: live([]),
          activity: () => none,
          preview: () => partial<MoneyPreview>({ problems: [] }),
        }),
        markets: live([]),
        holdings: live([]),
        positions: live([]),
        account: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
      });
    turn = (page) =>
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug, open: opened })}>
            <MoneyIn trail={[page]} />
          </HouseIs.Provider>,
        ),
      );
    turn(first);
    return root;
  };
  const end = (words: string) =>
      [...box.querySelectorAll('[aria-label="To"] button')].find((b) => b.textContent === words) as HTMLButtonElement | undefined,
    tab = () => box.querySelector('.lens [aria-pressed="true"], .lens [aria-selected="true"], .lens [aria-checked="true"]')?.textContent,
    amount = () => box.querySelector<HTMLInputElement>('.m-amount input')?.value;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let root = show([wallet]);
  try {
    // nothing leads from trading to an address for this person, so nothing offers it
    expect(end('An address')).toBeUndefined();
    act(() => root.unmount());

    root = show([wallet, straight, own]);
    expect(end('Your wallet')?.getAttribute('aria-checked')).toBe('true');
    act(() => end('An address')!.click());
    expect([tab(), amount(), end('An address')?.getAttribute('aria-checked')]).toEqual(['Withdraw', '50', 'true']);
    const field = box.querySelector<HTMLInputElement>('input[placeholder="0x…"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, to);
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
    });
    await act(async () => void (await vi.advanceTimersByTimeAsync(SEEN)));
    act(() => box.querySelector<HTMLButtonElement>('.m-go')!.click());
    const draft = { do: 'send', asset: 'USDC', amount: '50', from: 'trading', to };
    expect(opened).toHaveBeenLastCalledWith('stage', 0, 'go', { k: 'suremoney', draft }, true);

    act(() => end('Your wallet')!.click());
    expect([tab(), amount()]).toEqual(['Withdraw', '50']);
    await act(async () => void (await vi.advanceTimersByTimeAsync(SEEN)));
    act(() => box.querySelector<HTMLButtonElement>('.m-go')!.click());
    const home = { do: 'move', asset: 'USDC', amount: '50', from: 'trading', to: 'wallet' };
    expect(opened).toHaveBeenLastCalledWith('stage', 0, 'go', { k: 'suremoney', draft: home }, true);
    act(() => end('An address')!.click());
    expect(box.textContent).not.toContain(to);
    act(() => root.unmount());

    // Trading can give nothing now and the wallet could: the form stays at trading, says why, and nothing can be reviewed.
    const why = 'No USDC in your trading account can be withdrawn now.',
      off = { words: why, until: null };
    opened.mockClear();
    root = show([{ ...wallet, most: '0', off }, { ...straight, most: '0', off }, own], {
      k: 'send',
      to,
      name: null,
      amount: '5',
      from: 'trading',
    });
    await act(async () => void (await vi.advanceTimersByTimeAsync(SEEN)));
    expect(box.textContent).toContain(why);
    act(() => box.querySelector<HTMLButtonElement>('.m-go')!.click());
    expect(opened).not.toHaveBeenCalled();
    // and it is the wallet's money only for who chooses that
    act(() => box.querySelector<HTMLButtonElement>('[aria-label="From"] [aria-label="Your wallet"]')!.click());
    await act(async () => void (await vi.advanceTimersByTimeAsync(SEEN)));
    act(() => box.querySelector<HTMLButtonElement>('.m-go')!.click());
    expect(opened).toHaveBeenLastCalledWith('stage', 0, 'go', { k: 'suremoney', draft: { ...draft, amount: '5', from: 'wallet' } }, true);

    // Nobody knows what lies in trading: that is said, and it is no zero.
    act(() => root.unmount());
    root = show([{ ...straight, most: null, fee: null }], { k: 'people', from: 'trading' });
    expect(box.querySelector('.m-end small')?.textContent).toBe('Not read');

    // The only coin that can be sent isn't the one the form begins with, so it stands there to be chosen.
    act(() => root.unmount());
    root = show([{ ...own, asset: 'ETH', most: '0.5' }], { k: 'people' });
    act(() => box.querySelector<HTMLButtonElement>('.m-coins button[title="ETH"]')!.click());
    expect(box.querySelector('.m-coins [aria-checked="true"]')?.textContent).toContain('ETH');

    // another page in the same form is no withdrawal any more
    turn({ k: 'people', from: 'trading' });
    expect(tab()).toBe('Withdraw');
    turn({ k: 'shift', from: 'wallet', to: 'trading' });
    expect(tab()).toBe('Move');
  } finally {
    vi.useRealTimers();
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: a form that says only that the wallet is empty, while the money lies in trading (seen on the Mac, 25 Dec 2026); a move that brings
// the fee too little; one that is offered again while the first is on its way; and one into a wallet that can't pay the network, where it
// would lie and go nowhere.
test('a send from an empty wallet offers the move that is missing, and only where it is all that is missing', async () => {
  const to = '0x52908400098527886E0F7030069857D2E4169EE7',
    empty = 'Your wallet holds no USDC that can be sent.',
    box = document.createElement('div'),
    opened = vi.fn();
  const none = Object.assign(live(partial<Activity>({ lines: [] })), { older: async () => false });
  let arrive = (): void => {};
  /** Read only once the page stands there already, as after a reload. */
  const later = <T,>(value: T): Live<T> => {
    const heard = new Set<() => void>();
    let now: Known<T> = { is: 'loading' };
    arrive = () => {
      now = { is: 'known', value, at: 0 };
      for (const tell of heard) tell();
    };
    return { read: () => now, watch: (tell) => (heard.add(tell), () => heard.delete(tell)) };
  };
  const onWay = partial<Move>({
    id: 'm',
    kind: 'withdraw',
    amount: '6',
    fee: '1',
    arrives: '5',
    from: { where: 'trading' },
    startedAt: 0,
    state: 'moving',
    now: { where: 'trading', words: 'TEST' },
    steps: [],
    needs: null,
  });
  const plugOf = ({ dry = null, coming = false, lies = null }: { dry?: string | null; coming?: boolean; lies?: string | null }): Plug => {
    const way = partial<Way>({ asset: 'USDC', network: 'Test', off: null, needs: [], dangers: [], feeWords: 'TEST', takes: 10 }),
      out: Way = { ...way, id: 'out', from: 'trading', to: 'wallet', most: '100', fee: '1', dry },
      pays: Way = { ...way, id: 'pays', from: 'wallet', to: 'somebody', most: lies, fee: '0' },
      stop = (words: string) => partial<MoneyPreview>({ problems: [{ field: 'amount', words, weight: 'stops' }] }),
      money = partial<Money>({
        ways: later(lies ? [out, pays] : [out]),
        people: live([]),
        gaps: live([]),
        activity: () => none,
        moves: live(coming ? [partial<Move>({ ...onWay, endedAt: null, asset: 'USDC', to: { where: 'wallet' } })] : []),
        preview: (d) =>
          d.do === 'send' ? stop(empty) : cmp(d.amount, '100') > 0 ? stop('Less may leave.') : partial<MoneyPreview>({ problems: [] }),
        review: async () => ({ refused: 'TEST', words: empty }),
      });
    return partial<Plug>({
      money,
      who: live(partial<Who>({ as: 'person' })),
      markets: live([]),
      holdings: live([]),
      positions: live([]),
      account: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
    });
  };
  // The test's own clock, so that nobody sits through the moment in which new words are seen.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const seen = () => act(async () => void (await vi.advanceTimersByTimeAsync(SEEN)));
  const show = async (amount: string, how: Parameters<typeof plugOf>[0]) => {
    const root = createRoot(box);
    opened.mockClear();
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug: plugOf(how), open: opened })}>
          <MoneyIn trail={[{ k: 'send', to, name: null, amount }]} />
        </HouseIs.Provider>,
      ),
    );
    act(() => arrive());
    // new words on the button are seen before a press on them counts
    await seen();
    expect(box.querySelector('.m-go')?.hasAttribute('data-fresh')).toBe(false);
    const go = box.querySelector<HTMLButtonElement>('.m-go')!,
      said = { typed: box.querySelector<HTMLInputElement>('.m-amount input')?.value, words: box.textContent, go: go.textContent };
    act(() => go.click());
    act(() => root.unmount());
    return said;
  };
  /** The same on the phone, where the sentence leads straight to the review. */
  const phone = async (amount: string, how: Parameters<typeof plugOf>[0]) => {
    const root = createRoot(box);
    opened.mockClear();
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug: plugOf(how) })}>
          <Opens.Provider value={opened}>
            <PhoneSureMoney draft={{ do: 'send', asset: 'USDC', amount, from: 'wallet', to }} at={3} />
          </Opens.Provider>
        </HouseIs.Provider>,
      ),
    );
    await seen();
    expect(box.querySelector('.lead')?.textContent).toBe(empty);
    act(() => arrive());
    const offer = box.querySelector<HTMLButtonElement>('.s-again'),
      said = { words: box.textContent, go: offer?.textContent };
    act(() => offer?.click());
    act(() => root.unmount());
    return said;
  };
  const page = (amount: string) => expect.objectContaining({ k: 'shift', from: 'trading', to: 'wallet', amount });

  const whole = await show('5', {});
  expect(whole.typed).toBe('5');
  expect(whole.words).toContain('0x5290');
  expect(whole.words).toContain(empty);
  expect(whole.go).toContain('Move $6.00 from trading first');
  expect(opened).toHaveBeenLastCalledWith('stage', 0, 'first', page('6'), undefined);

  expect((await phone('5', {})).go).toBe('Move $6.00 from trading first');
  expect(opened).toHaveBeenLastCalledWith(page('6'), 3);

  // only what is missing, to the last digit
  expect((await show('5.005', { lies: '2' })).go).toContain('Move $4.005 from trading first');
  expect(opened).toHaveBeenLastCalledWith('stage', 0, 'first', page('4.005'), undefined);

  for (const [amount, how, words] of [
    ['5', { dry: 'ETH' }, 'Your wallet needs $5.00 and a little ETH on Test first.'],
    ['5', { coming: true }, 'A transfer to your wallet is pending.'],
    ['100', {}, empty],
  ] as const) {
    const held = await show(amount, how);
    expect(held.words).toContain(words);
    expect(held.go).toContain('Review');
    expect(opened).not.toHaveBeenCalled();
    const there = await phone(amount, how);
    expect(there.words).toContain(words);
    expect(there.go).toBeUndefined();
  }
  vi.useRealTimers();
});

const SOMEBODY = '0x52908400098527886E0F7030069857D2E4169EE7';
/** Somebody who pays an address: what their wallet and their savings hold, and how trading lets dollars go. */
const payer = ({
  wallet: lies,
  savings = '0',
  out = '0',
  straight = null,
}: {
  wallet: Dec;
  savings?: Dec;
  /** What trading can send to the wallet. */ out?: Dec;
  /** What trading can send to an address. Null: no way leads there. */ straight?: Dec | null;
}) => {
  const bring = vi.fn(async (_need: string) => ({ refused: 'savings.dry', words: 'All of it is lent out right now.' })),
    way = partial<Way>({ asset: 'USDC', network: 'Base', chainId: 8453, off: null, needs: [], dangers: [], feeWords: 'TEST', takes: 10 }),
    ways: Way[] = [
      { ...way, id: 'pays', from: 'wallet', to: 'somebody', most: lies, fee: '0' },
      { ...way, id: 'out', from: 'trading', to: 'wallet', most: out, fee: '1', dry: null },
      ...(straight === null ? [] : [{ ...way, id: 'straight', from: 'trading', to: 'somebody', most: straight, fee: '1' } as Way]),
    ],
    preview = (d: MoneyDraft): MoneyPreview => {
      const by = ways.find((w) => w.from === d.from && w.to === (d.do === 'send' ? 'somebody' : d.to)),
        most = by?.most ?? '0';
      return partial<MoneyPreview>({
        amount: d.amount,
        arrives: d.amount,
        fee: by?.fee ?? '0',
        way: by ?? null,
        problems: cmp(d.amount, most) > 0 ? [{ field: 'amount', words: `Only $${most} can go.`, weight: 'stops' }] : [],
      });
    },
    nothing = live([]),
    plug = partial<Plug>({
      mode: 'test',
      money: partial<Money>({
        ways: live(ways),
        people: nothing,
        gaps: nothing,
        moves: nothing,
        statements: nothing,
        places: nothing,
        mayLeave: live(lies),
        review: async (d) =>
          preview(d).problems.length
            ? { refused: 'TEST', words: `Available in your wallet now: $${lies}.` }
            : partial<MoneyReviewed>({ id: 'r', until: Date.now() + 60_000, preview: preview(d), words: 'TEST', steps: [], must: [] }),
        activity: () =>
          Object.assign(live(partial<Activity>({ lines: [], sums: partial<Activity['sums']>({ in: '0', out: '0', fees: '0' }) })), {
            older: async () => false,
          }),
        preview,
      }),
      spend: partial<NonNullable<Plug['spend']>>({
        now: live({ now: '500', bills: null, atShop: null, stillComing: '0', parts: [{ pocket: 'savings', amount: savings }] }),
        savesOn: () => 8453,
      }),
      more: partial<NonNullable<Plug['more']>>({
        part: async () => partial<SavingsPart>({ bring }) as never,
        rooms: nothing,
        holds: nothing,
      }),
      who: live(partial<Who>({ as: 'person', name: null, blocked: null })),
      markets: nothing,
      holdings: live([partial<Holding>({ asset: 'USDC', where: 'wallet', amount: lies })]),
      holds: nothing,
      dangers: nothing,
      orders: nothing,
      watchlist: { ...nothing, set: () => undefined },
      quotes: live({}),
      quote: () => live({}) as never,
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
      positions: nothing,
      account: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
    });
  return { plug, bring };
};

// Catches: "Dollars in your wallet $100.00 → −$30.00" before savings put in the rest (the beta, 1 Jan 2027, #22741), and "→ $0.00" there on the phone.
test('a payment of more than the wallet holds never says that less than nothing, or nothing, is left', async () => {
  const { plug, bring } = payer({ wallet: '100', savings: '400' }),
    to = SOMEBODY;
  const shows = async (page: JSX.Element, press?: string): Promise<string> => {
    const box = document.body.appendChild(document.createElement('div')),
      root = createRoot(box);
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, open: vi.fn() })}>
          <Opens.Provider value={vi.fn()}>{page}</Opens.Provider>
        </HouseIs.Provider>,
      ),
    );
    const words = box.textContent;
    const button = [...box.querySelectorAll('button')].find((one) => one.textContent.startsWith(press ?? '–'));
    if (press) await act(async () => button!.click());
    act(() => root.unmount());
    box.remove();
    return words;
  };
  const mac = (amount: string) => shows(<MoneyIn trail={[{ k: 'send', to, name: null, amount }]} />),
    phone = (amount: string, press?: string) => shows(<SendForm to={to} name={null} amount={amount} at={2} />, press);
  for (const amount of ['130', '150', '100.000001']) {
    const there = await mac(amount);
    expect(there).toMatch(/Dollars in your wallet\$100\.00(?! ?[-−$→])/);
    expect(there).toContain('Your savings have the rest.');
    expect(there).not.toMatch(/[-−]\$/);
    // Catches: on the phone only "Available in your wallet now: $100." and a Review that stays off (2 Jan 2027, #23632).
    const held = await phone(amount, 'Take it out of savings first');
    expect(held).toMatch(/Dollars in your wallet\$100\.00(?! ?[-−$→])/);
    expect(held).toContain('Your savings have the rest.');
    expect(bring).toHaveBeenLastCalledWith(amount);
  }
  // Catches: Search leading to a review on the laptop that offers nothing but a dead "Hold to send" (2 Jan 2027, #23632).
  const draft: MoneyDraft = { do: 'send', asset: 'USDC', amount: '150', from: 'wallet', to };
  for (const review of [<Review key="mac" draft={draft} />, <PhoneSureMoney key="phone" draft={draft} at={1} />]) {
    bring.mockClear();
    expect(await shows(review, 'Take it out of savings first')).toContain('Your savings have the rest.');
    expect(bring).toHaveBeenCalledExactlyOnceWith('150');
  }
  bring.mockClear();
  // what the wallet can pay alone keeps both figures, down to the last cent
  expect(await mac('60')).toContain('Dollars in your wallet$100.00 $40.00');
  expect(await mac('100')).toContain('Dollars in your wallet$100.00 $0.00');
  const enough = await phone('60', 'Review');
  expect(enough).toContain('Dollars in your wallet$100.00 → $40.00');
  expect(enough).not.toContain('savings');
  expect(bring).not.toHaveBeenCalled();
});

const payFromTo = (where: 'wallet' | 'trading') => ({
  k: 'suremoney',
  draft: { do: 'send', asset: 'USDC', amount: '200', from: where, to: SOMEBODY },
});
// Catches: one way into a payment that stops, or takes the money from another place than the others do. It was repaired four times, each time for the
// screens that still lacked it (2 Jan 2027, #23632: #23640, #23647, #23666, #23686).
test.each<[string, Parameters<typeof payer>[0], { page: unknown; press: string; brings?: unknown; says?: string }]>([
  [
    'the wallet has enough',
    { wallet: '500', savings: '400', out: '900', straight: '900' },
    { page: payFromTo('wallet'), press: 'Hold to send' },
  ],
  [
    'savings have the rest',
    { wallet: '100', savings: '400' },
    {
      page: payFromTo('wallet'),
      says: 'Your savings have the rest.',
      press: 'Take it out of savings first',
      brings: 'out of savings: 200',
    },
  ],
  [
    'an empty wallet, and trading pays an address itself',
    { wallet: '0', out: '900', straight: '900' },
    { page: payFromTo('trading'), press: 'Hold to send' },
  ],
  [
    'an empty wallet, and trading pays only into it',
    { wallet: '0', out: '900' },
    {
      page: payFromTo('wallet'),
      says: 'Move $201.00 from trading first',
      press: 'Move $201.00 from trading first',
      brings: { k: 'shift', from: 'trading', to: 'wallet', amount: '201' },
    },
  ],
])(
  'a payment goes the same way from the form, Search and the review, on laptop, phone and desk: %s',
  async (_, has, { page, press, brings, says }) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { plug, bring } = payer(has),
      passes = () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(1000);
          await vi.dynamicImportSettled();
          await vi.advanceTimersByTimeAsync(1000);
        });
    /** Draws one screen, does something there, and answers with the page that opened or with what was asked of savings. */
    const on = async (screen: JSX.Element, does: (box: HTMLElement) => unknown): Promise<unknown> => {
      const opened = vi.fn(),
        box = document.body.appendChild(document.createElement('div')),
        root = createRoot(box);
      bring.mockClear();
      try {
        await act(async () =>
          root.render(
            <HouseIs.Provider
              value={partial<House>({ plug, open: opened, times: partial<NonNullable<House['times']>>({ line: new Moment() }) })}
            >
              <Opens.Provider value={opened}>{screen}</Opens.Provider>
            </HouseIs.Provider>,
          ),
        );
        await passes();
        await does(box);
        await passes();
        return bring.mock.calls.length
          ? `out of savings: ${bring.mock.calls.flat().join()}`
          : opened.mock.calls.flat().find((x) => !!x && typeof x === 'object' && 'k' in x);
      } finally {
        act(() => root.unmount());
        box.remove();
      }
    };
    const presses = (words: string) => (box: HTMLElement) =>
      act(async () => {
        const button = [...box.querySelectorAll('button')].find((one) => one.textContent.startsWith(words));
        (button ?? expect.fail(`no "${words}" in: ${box.textContent}`)).click();
      });
    /** The payment typed into the line, its answer read, and taken with Enter. */
    const types = async (box: HTMLElement): Promise<void> => {
      const field = box.querySelector<HTMLInputElement>('input')!;
      act(() => {
        field.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, `send 200 to ${SOMEBODY}`);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await passes();
      if (says) expect(box.textContent).toContain(says);
      await act(async () => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    };
    const LaptopSearch = (): JSX.Element => {
      const { open } = useContext(HouseIs),
        go = (p: Page): void => open('home', 0, '', p),
        cmd = useCommand({ plug, go, room: () => undefined, here: () => null });
      return <Palette plug={plug} go={go} cmd={cmd} home reviewing={false} />;
    };
    const PhoneSearch = (): JSX.Element => (
      <Dock
        plug={plug}
        open={useContext(Opens)}
        under={false}
        covered={false}
        here={null}
        room="home"
        visit={() => undefined}
        box={{ current: null }}
      />
    );
    const DeskSearch = (): JSX.Element => <Commands initial="" {...useDeskReader()} />,
      shell = partial<NonNullable<ContextType<typeof Shell>>>({
        market: 'BTC-PERP',
        connected: true,
        popup: vi.fn(),
        go: vi.fn(),
        review: vi.fn(),
        tell: vi.fn(),
      });
    const form = { to: SOMEBODY, name: null, amount: '200' },
      { draft } = page as { draft: MoneyDraft };
    try {
      for (const [device, search, write, sure] of [
        ['laptop', <LaptopSearch key="s" />, <MoneyIn key="f" trail={[{ k: 'send', ...form }]} />, <Review key="r" draft={draft} />],
        ['phone', <PhoneSearch key="s" />, <SendForm key="f" {...form} at={2} />, <PhoneSureMoney key="r" draft={draft} at={1} />],
      ] as const) {
        // Search leads to the review, also where something has to come first: there the review offers it.
        expect(await on(search, types), `${device}, Search`).toEqual(page);
        expect(await on(write, presses(brings ? press : 'Review')), `${device}, form`).toEqual(brings ?? page);
        if (brings) expect(await on(sure, presses(press)), `${device}, review`).toEqual(brings);
        else
          await on(sure, (box) => {
            expect(box.textContent, `${device}, review`).toContain(press);
            expect(box.textContent, `${device}, review`).not.toContain('Available in your wallet now');
          });
      }
      // The desk has no page for it: its Search shows the review itself, and there the same step comes first.
      const review = vi.spyOn(plug.money!, 'review'),
        now = Date.now;
      let late = 0;
      vi.spyOn(Date, 'now').mockImplementation(() => now() + late);
      const asked = await on(
        <Engine.Provider value={plug}>
          <Shell.Provider value={shell}>
            <DeskSearch />
          </Shell.Provider>
        </Engine.Provider>,
        async (box) => {
          await types(box);
          await passes();
          const sheet = box.querySelector('.commandAsk') ?? expect.fail(`no review on the desk: ${box.textContent}`);
          expect(review.mock.calls, 'desk, Search').toEqual([[draft]]);
          if (!brings) return expect(sheet.textContent, 'desk, review').toMatch(/^ReviewTEST.*Confirm/);
          expect(sheet.textContent, 'desk, review').toContain(`To ${SOMEBODY}`);
          expect(sheet.textContent, 'desk, review').not.toContain('Confirm');
          // A press right after it opened doesn't count: the sheet has to have been there to be read.
          await presses(press)(box);
          expect(box.textContent).toContain('Read it first.');
          late = 5000;
          await presses(press)(box);
        },
      );
      if (typeof brings === 'string') expect(asked, 'desk, review').toBe(brings);
      else if (brings) {
        const { from, to, amount } = brings as Extract<Page, { k: 'shift' }>;
        expect(review.mock.lastCall, 'desk, the move has a review of its own').toEqual([{ do: 'move', asset: 'USDC', amount, from, to }]);
      }
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  },
);

// Catches: preparing a hidden room downloading statements for everyone who only looks at a chart.
test('a month waits for the room to show', () => {
  const statements = live<readonly Statement[]>([]);
  const read = vi.spyOn(statements, 'read');
  const plug = partial<Plug>({ who: signedIn, money: partial<Money>({ statements }) });
  const root = createRoot(document.createElement('div'));
  const draw = (ahead: boolean) =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Months ahead={ahead} />
        </HouseIs.Provider>,
      ),
    );
  try {
    draw(true);
    expect(read).not.toHaveBeenCalled();
    draw(false);
    expect(read).toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});

// Catches: "Save it as a file" lying over the lines of a month on a small Mac (seen at 1440 × 900, 25 Dec 2026).
test('the file of a month has a row of its own under the figures', () => {
  const month = partial<Statement>({
      id: '2026-12',
      name: 'December 2026',
      from: Date.UTC(2026, 11, 1),
      running: true,
      start: '100',
      end: '95.17',
      corrected: '0.17',
      in: '0',
      out: '0',
      trading: '-5',
      coins: '0',
      funding: '0',
      fees: '0',
      note: 'TEST',
    }),
    plug = partial<Plug>({ who: signedIn, money: partial<Money>({ statements: live([month]) }) }),
    box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Months />
      </HouseIs.Provider>,
    ),
  );
  expect(box.querySelectorAll('.mo-line')).toHaveLength(9);
  // Catches: a month that doesn't say when it begins, and a correction that is counted and not told.
  expect(box.querySelector('.mo-line')?.textContent).toBe('Opening balance1 Dec, 00:00 UTC$100.00');
  expect([...box.querySelectorAll('.mo-line')].map((one) => one.textContent)).toContain('Correction+$0.17');
  expect(box.querySelector('.mo-line button')).toBeNull();
  expect(box.querySelector('.mo-foot button')?.textContent).toBe('Export as a file');
  act(() => root.unmount());
});

// Catches: eleven lines of a month printed over each other, and "You have now" behind the note (#22828). The heights are those of the card at 1440 × 900.
test.each([
  ['eleven lines with a note', { savings: '3.2', apart: '-12.5', corrected: '0.17' }, 86, true],
  ['eight lines', {}, 30, false],
] as const)('a month whose lines don’t fit one under the other has two columns: %s', (_, more, foot, two) => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly #tell: (told: readonly unknown[]) => void;
      constructor(tell: (told: readonly unknown[]) => void) {
        this.#tell = tell;
      }
      observe(): void {
        this.#tell([]);
      }
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  const high = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('mo-in') ? 194 : this.classList.contains('mo-foot') ? foot : 0;
  });
  const month = partial<Statement>({
      id: '2026-12',
      name: 'December 2026',
      from: Date.UTC(2026, 11, 1),
      running: true,
      start: '100',
      end: '95.87',
      in: '10',
      out: '-2',
      trading: '-5',
      coins: '1',
      funding: '-1',
      fees: '-1',
      note: 'TEST',
      ...more,
    }),
    plug = partial<Plug>({ who: signedIn, money: partial<Money>({ statements: live([month]) }) }),
    box = document.createElement('div'),
    root = createRoot(box);
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Months />
        </HouseIs.Provider>,
      ),
    );
    expect(box.querySelectorAll('.mo-line')).toHaveLength(two ? 11 : 8);
    expect(box.querySelector('.mo-lines')!.classList.contains('two')).toBe(two);
  } finally {
    act(() => root.unmount());
    high.mockRestore();
    vi.unstubAllGlobals();
  }
});

// Catches: "… and was found only…", the note under a month with a correction cut after two lines at 1440 × 900 (#22351).
test('the note of a month is never cut off in a low box', () => {
  const rules = readFileSync('src/next/ui/glass/money.css', 'utf8').replace(/\s+/g, ' ');
  const words = /&\.low \.words \{([^}]*)/.exec(rules)?.[1];
  expect(words).toContain('flex: 1 0 100%;');
  expect(words).toContain('overflow-y: auto;');
  expect(words).not.toMatch(/line-clamp|overflow: hidden/);
});

// Catches: "$19,554.33 not coun…", the wallet for orders beside a copied account at 1440 × 900 (#22447).
test('what stands beside a sum in the narrow list is never cut off', () => {
  const rules = readFileSync('src/next/ui/glass/money.css', 'utf8').replace(/\s+/g, ' ');
  const narrow = rules.slice(rules.indexOf('@container (max-width: 10em)'), rules.indexOf('/* ---- the places */'));
  expect(/& button \{([^}]*)/.exec(narrow)?.[1]).toContain('flex-wrap: wrap;');
  const beside = /& small \{([^}]*)/.exec(narrow)?.[1];
  expect(beside).toContain('white-space: normal;');
  expect(beside).not.toMatch(/ellipsis|overflow: hidden/);
});

// Catches: "Payments use it au…" in the panel of savings at 1440 × 900 (#22625).
test('why money can’t be withdrawn is never cut off in the panel of its place', () => {
  const rules = (file: string) => readFileSync(`src/next/ui/${file}`, 'utf8').replace(/\s+/g, ' ');
  expect(rules('columns/money.tsx')).toContain('<Part whole name={s.words}');
  expect(/\.columns \.part\.whole \{([^}]*)\}/.exec(rules('columns/columns.css'))?.[1]).toMatch(/height: auto;.*white-space: normal;/);
  expect(/& \.part\.whole \{([^}]*)\}/.exec(rules('glass/stage.css'))?.[1]).toContain('height: auto;');
  expect(/& \.part\.whole \.name \{([^}]*)\}/.exec(rules('phone/phone.css'))?.[1]).toContain('white-space: normal;');
});

// Catches: "One coin. Only dollars can be withd…", over the coins in Trading beside a loan at 1440 × 900 (#22628).
test('that only dollars can be withdrawn is never cut off over the coins', () => {
  const rules = readFileSync('src/next/ui/glass/money.css', 'utf8').replace(/\s+/g, ' ');
  const line = /\.money \.v-coins \.v-group \{(.*?\}) \}/.exec(rules)?.[1];
  expect(line).toContain('height: auto;');
  expect(/& \.name \{([^}]*)/.exec(line ?? '')?.[1]).toContain('white-space: normal;');
});

// Catches: "Coins you can own" on top of "Recent transfers", and "BTC sh…", beside two coins, two trades and an order at 1440 × 900 (#23143).
test('the coins to buy give way before their heading lies on another, and the names of trades have their width', () => {
  const rules = readFileSync('src/next/ui/glass/money.css', 'utf8').replace(/\s+/g, ' ');
  expect(/\.money \.f-rest \{([^}&]*)/.exec(rules)?.[1]).toContain('container: rest / size;');
  // 11 over the card, 42 for its heading, 30 for a line and 10 under it make 93.
  expect(rules).toContain('@container rest (max-height: 92px) { .money .offers { display: none; } }');
  expect(readFileSync('src/next/ui/glass/money-picture.tsx', 'utf8')).toMatch(/<div className="f-rest">\s*<Pane className="offers"/);
  const wide = /@media \(max-width: 1900px\) \{ \.money:has\(> \.flow\.few \.v-two:not\(\.one\)\) \{([^}]*)/.exec(rules)?.[1];
  expect(wide).toContain('--lead: 1.7fr;');
  // The picture divides its width by it, and nothing later in the sheet gives the picture columns of its own.
  const columns = [...rules.matchAll(/\.money \.flow(?:\.few)? \{([^}&]*)/g)].map((m) => m[1]!).filter((m) => m.includes('grid-template'));
  expect(columns).toEqual([expect.stringContaining('/ minmax(0, var(--lead)) var(--gap) minmax(0, 1fr)')]);
});

// Catches: "Savi $283.65" under Pay somebody, and the three tiles there behind "Month by month", at 1440 × 900 (#23698).
test('savings keep their whole name beside Get paid and a shop, and the three never lie over the months', () => {
  const rules = readFileSync('src/next/ui/glass/money.css', 'utf8').replace(/\s+/g, ' ');
  // 57 for the name, 104 for a sum of seven digits and 18 around them make 179.
  const narrow = rules.slice(
    rules.indexOf('@container vessel (max-width: 179px) { .money .m-pair:has(.aparts + .aparts) .savings .v-head {'),
  );
  expect(narrow.slice(0, 200)).toContain('flex-direction: column;');
  // From outside 44, a wallet of one line 56, people 32, two roads of 22 and 11 over tiles of 46 make 233, and the gap under the people 11 or 22 more.
  const low = (high: number, side: string) =>
    rules.includes(
      `@container places (max-height: ${high}px) { .money .f-right${side} .m-pair:has(.aparts) .aparts .v-head { height: 34px; } }`,
    );
  expect([low(254, '.pays'), low(243, '')]).toEqual([true, true]);
});

// Catches: "Only you have the key, on Base S…" under Your wallet at 1440 × 900 (#23763).
test('the line under Your wallet goes on below instead of losing the name of the network', () => {
  const rules = readFileSync('src/next/ui/glass/money.css', 'utf8').replace(/\s+/g, ' ');
  const at = rules.indexOf('.money .vessel.wallet .v-head {');
  expect(at).toBeGreaterThan(-1);
  const head = rules.slice(at, rules.indexOf('} }', at));
  expect(head).toContain('height: auto; min-height: 56px;');
  expect(head).toMatch(/& small \{ white-space: normal;/);
});

// Catches: rejecting a wallet signature or leaving a move at `needs.what === 'signature'` immediately re-prompting the wallet via `sign()`.
test('does not automatically re-prompt the wallet when a move waits for a signature', async () => {
  const reply = vi.fn(async () => ({ ok: true as const }));
  const move = partial<Move>({
    id: 'm',
    endedAt: null,
    state: 'needs you',
    needs: { what: 'signature', words: 'Rejected in your wallet. Nothing was sent.', until: null },
  });
  const money = partial<Money>({ moves: live([move]), reply });
  await sign(money, 'm');
  expect(reply).not.toHaveBeenCalled();
});

// Catches: IEEE-754 float slider/share quantization drifting by 1e-12, dropping a unit on 0.29*100, producing scientific notation (5e-8)
// that good() rejects, or rounding up past available balance via toPrecision(8); types accept any string in the amount field.
test('money slider and share chips produce exact Dec amounts that never drift or overshoot the balance', () => {
  // 0.1 + 0.2 is 0.30000000000000004 in IEEE-754 float, and 0.29 * 100 is 28.999999999999996
  expect(sliderAmount('100', 0.1 + 0.2, true)).toBe('30');
  expect(sliderAmount('100', 0.29, true)).toBe('29');
  expect(sliderAmount('1', 0.29, true)).toBe('0.29');
  expect(sliderAmount(add('0.1', '0.2'), 1, false)).toBe('0.3');
  expect(sliderAmount(add('0.1', '0.2'), 0.5, false)).toBe('0.15');

  // 100% of an exact balance: USDC floors to whole cents, coins keep exact balance, neither overshoots
  expect(sliderAmount('100.005', 1, true)).toBe('100');
  expect(sliderAmount('100.005', 1, false)).toBe('100.005');
  expect(sliderAmount('100.005', 0.995, false)).toBe('100.005');
  expect(sliderAmount('100.005', 1.25, false)).toBe('100.005');
  expect(sliderAmount('100.005', '0.5', true)).toBe('50');

  // Tiny and huge balances stay canonical Dec strings without scientific notation or overshoot
  const tiny = sliderAmount('0.0000001', 0.5, false);
  expect(tiny).toBe('0.00000005');
  expect(isDec(tiny)).toBe(true);

  const huge = sliderAmount('999999999999.99', 0.994, true);
  expect(isDec(huge)).toBe(true);
  expect(cmp(huge, '999999999999.99')).toBeLessThanOrEqual(0);

  // Empty/degenerate bounds
  expect(sliderAmount('100.005', 0.004, true)).toBe('');
  expect(sliderAmount('100.005', Number.NaN, true)).toBe('');
  expect(sliderAmount(null, 1, true)).toBe('');
  expect(sliderAmount('0', 1, false)).toBe('');
  expect(sliderAmount('0.005', 1, true)).toBe('');

  // Coin share chips (Quarter, Half) stay exact Dec without float toPrecision(6) drift or scientific notation
  expect(part('100.005', 2)).toBe('50.0025');
  expect(part('100.005', 4)).toBe('25.00125');
  expect(part('0.0000001', 4)).toBe('0.000000025');
  expect(part('999999999.99', 2)).toBe('499999999.995');
  expect(part(null, 2)).toBe('0');
});

// Catches: the shares beside the places of one total coming to 99.9%, because each was rounded by itself (#18707).
test('the shares of all the money add up to 100.0%, and what isn’t counted has none', () => {
  const box = document.createElement('div'),
    root = createRoot(box),
    place = (where: Place['where'], mayLeave: string, more: Partial<Place> = {}): Place =>
      partial<Place>({ where, read: 'known', value: mayLeave, mayLeave, stuck: [], at: 0, ...more }),
    behind = (amount: string): Partial<Place> => ({
      stuck: [partial<Place['stuck'][number]>({ why: 'orders', words: 'Behind your orders', amount })],
    }),
    shares = (...places: Place[]): string[] => {
      const plug = partial<Plug>({
        who: signedIn,
        money: partial<Money>({
          activity: () => Object.assign(live(partial<Activity>({ lines: [] })), { older: async () => false }),
          ways: live([]),
          people: live([]),
          moves: live([]),
          places: live(places),
          gaps: live([]),
        }),
        markets: live([]),
        holdings: live([]),
        account: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
        positions: live([]),
      });
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <MoneyRoom {...partial<RoomProps>({ trail: [] })} />
          </HouseIs.Provider>,
        ),
      );
      return [...box.querySelectorAll('.m-keys small')].map((x) => x.textContent!.split(',')[0]!);
    };
  try {
    expect(shares(place('trading', '10', behind('10')), place('wallet', '10'))).toEqual(['33.4%', '33.3%', '33.3%']);
    expect(shares(place('wallet', '7', { aside: true }), place('trading', '10', behind('10')), place('spending', '10'))).toEqual([
      'not counted',
      '33.4%',
      '33.3%',
      '33.3%',
    ]);
  } finally {
    act(() => root.unmount());
  }
});

// Catches: the form for an address giving way to the one for names, with all that was typed in it, once "can be paid by name" is read (#23765).
test('an address and an amount that were typed stay when paying by name is read a moment later, and an untouched form gives way', () => {
  const address = '0x52908400098527886E0F7030069857D2E4169EE7';
  const shows = (type: (put: (at: string, value: string) => void, box: HTMLElement) => void): HTMLElement => {
    const heard = new Set<() => void>();
    let here: Known<boolean> = { is: 'known', value: true, at: 0 };
    const says = (now: Known<boolean>): void =>
        act(() => {
          here = now;
          heard.forEach((tell) => tell());
        }),
      activity = Object.assign(
        live(partial<Activity>({ lines: [], sums: partial<Activity['sums']>({ in: '0', out: '0', fees: '0', lines: 0 }) })),
        { older: async () => false },
      ),
      plug = partial<Plug>({
        who: signedIn,
        money: partial<Money>({
          ways: live([]),
          moves: live([]),
          gaps: live([]),
          places: live(wallet('known', '1000')),
          statements: live([]),
          years: live([]),
          people: live([]),
          preview: () => partial<MoneyPreview>({ problems: [], risk: null }),
          activity: () => activity,
        }),
        pay: partial<NonNullable<Plug['pay']>>({
          here: { read: () => here, watch: (tell: () => void) => (heard.add(tell), () => void heard.delete(tell)) },
          items: live([]),
          people: live([]),
          now: live({ most: '1000', off: null, links: false }),
          elsewhere: live([]),
          find: async () => null,
        }),
        markets: live([]),
        holdings: live([]),
        positions: live([]),
        account: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
      }),
      box = document.body.appendChild(document.createElement('div')),
      root = createRoot(box);
    try {
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <MoneyRoom {...partial<RoomProps>({ trail: [{ k: 'pay' }] })} />
          </HouseIs.Provider>,
        ),
      );
      // The connection goes, so the form for an address stands there, and comes back.
      says({ is: 'loading' });
      type((at, value) => {
        const input = box.querySelector<HTMLInputElement>(at)!;
        act(() => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
          input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        });
      }, box);
      says({ is: 'known', value: true, at: 1 });
      return box.cloneNode(true) as HTMLElement;
    } finally {
      act(() => root.unmount());
      box.remove();
    }
  };
  const to = '.m-line input[placeholder="0x…"]',
    amount = '.m-amount input',
    byName = 'input[placeholder="Their @handle"]';

  const whole = shows((put) => {
    put(to, address);
    put(amount, '25');
  });
  expect(whole.querySelector('.m-whom')?.textContent).toContain(address);
  expect(whole.querySelector<HTMLInputElement>(amount)?.value).toBe('25');
  expect(whole.querySelector(byName)).toBeNull();

  // Half an address is theirs as well, and so is an amount alone.
  expect(shows((put) => put(to, address.slice(0, 12))).querySelector<HTMLInputElement>(to)?.value).toBe(address.slice(0, 12));
  expect(shows((put) => put(amount, '25')).querySelector<HTMLInputElement>(amount)?.value).toBe('25');

  // Nothing was written: paying by name takes its place.
  const untouched = shows(() => {});
  expect(untouched.querySelector(byName)).not.toBeNull();
  expect(untouched.querySelector(to)).toBeNull();
});

// Catches: "$1,001.52" for the wallet under the bar, with $1,001.53 over it and on its card, while trading couldn't be read (the beta, 2 Jan 2027).
test('a place has the same cents under the bar, in the total and on its card, also while another place can’t be read', () => {
  const box = document.createElement('div'),
    root = createRoot(box),
    place = (where: Place['where'], read: Place['read'], value: string): Place =>
      partial<Place>({ where, read, value, mayLeave: value, stuck: [], at: Date.now(), keptBy: '' }),
    { places } = written({ holdings: [], places: [place('trading', 'unknown', '0'), place('wallet', 'known', '1001.528')] }),
    words = (of: string): string | undefined => box.querySelector(of)?.textContent,
    plug = partial<Plug>({
      who: signedIn,
      money: partial<Money>({
        activity: () => Object.assign(live(partial<Activity>({ lines: [] })), { older: async () => false }),
        ways: live([]),
        people: live([]),
        moves: live([]),
        places: live(places),
        gaps: live([
          partial<Gap>({ id: 'trading', where: 'trading', words: 'Your trading account couldn’t be read', asset: null, amount: null }),
        ]),
      }),
      markets: live([]),
      holdings: live([]),
      account: live(partial<Account>({ everything: '1001.528', part: true })),
      positions: live([]),
    });
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <MoneyRoom {...partial<RoomProps>({ trail: [] })} />
        </HouseIs.Provider>,
      ),
    );
    expect(words('.m-all')).toContain('$1,001.53');
    // its card writes `value`, and the picture with the cards isn't drawn here
    expect(places.find((p) => p.where === 'wallet')!.value).toBe('1001.53');
    expect([...box.querySelectorAll('.m-keys b')].map((x) => x.textContent)).toEqual(['$1,001.53']);
    // and the cent that isn't there is still promised to nobody
    expect(words('.m-keys small')).toContain('$1,001.52 can leave');
  } finally {
    act(() => root.unmount());
  }
});

// Catches: what went to Anna standing under "You and Ann", and everything of May under somebody called May.
test.each(['Ann', 'May'])('whoever sends to %s sees what went between the two of them, and nothing of anybody else', async (name) => {
  const [hers, another] = ['0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa', '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'],
    may = new Date(new Date().getFullYear() - 1, 4, 12).getTime(),
    names = new Map([
      [hers.toLowerCase(), name],
      [another, 'Anna'],
    ]),
    rows = rowsOf(
      namedIn(
        movedOf({
          ...none,
          passed: [
            passed('out', 'USDC', '30', 2, hash('d'), { with: hers.toLowerCase() }),
            passed('out', 'USDC', '45', 2, hash('e'), { with: another, at: may }),
          ],
        }),
        names,
      ),
      price,
    ),
    plug = partial<Plug>({
      who: signedIn,
      holdings: live([]),
      markets: live([]),
      account: live({}) as never,
      positions: live([]),
      money: partial<Money>({
        ways: live([]),
        places: live([]),
        moves: live([]),
        gaps: live([]),
        people: live([{ address: hers.toLowerCase(), name, times: 1 }] as never),
        activity: (ask = {}) => Object.assign(live(activityOf(rows, ask, 100, [], Date.now())), { older: async () => false }),
      }),
    }),
    box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Form
          t={{
            mode: 'send',
            from: 'wallet',
            to: 'trading',
            text: '',
            asset: 'USDC',
            note: '',
            pay: 'wallet',
            outside: true,
            who: { address: hers, name },
          }}
          set={() => {}}
        />
      </HouseIs.Provider>,
    ),
  );
  const said = box.querySelector('.m-past')?.textContent;
  expect(said).toContain(`You and ${name}`);
  expect(said).toContain('$30.00');
  expect(said).not.toContain('Anna');
  expect(said).not.toContain('$45.00');
  act(() => root.unmount());
});

// Catches: clicking Send before pay.here has loaded opens the address form, then pay.here resolving yanks SendForm away and replaces it with GlassPay (leaving Bombadil's "write a transfer" with no 0x address field).
test('Send keeps the address form when People finishes loading right after it was clicked', () => {
  type Here = ReturnType<NonNullable<Plug['pay']>['here']['read']>;
  const heard = new Set<() => void>();
  let here: Here = { is: 'loading' };
  const activity = Object.assign(
      live(partial<Activity>({ lines: [], sums: partial<Activity['sums']>({ in: '0', out: '0', fees: '0', lines: 0 }) })),
      { older: async () => false },
    ),
    money = partial<Money>({
      ways: live([]),
      moves: live([]),
      gaps: live([]),
      places: live(wallet('known', '1000')),
      statements: live([]),
      years: live([]),
      people: live([]),
      activity: () => activity,
    }),
    pay = partial<NonNullable<Plug['pay']>>({
      here: { read: () => here, watch: (tell: () => void) => (heard.add(tell), () => heard.delete(tell)) },
      items: live([]),
      people: live([]),
      now: live({ most: '1000', off: null, links: false }),
      elsewhere: live([]),
      find: async () => null,
    }),
    plug = partial<Plug>({
      who: signedIn,
      money,
      pay,
      markets: live([]),
      holdings: live([]),
      positions: live([]),
      account: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <MoneyRoom {...partial<RoomProps>({ trail: [] })} />
        </HouseIs.Provider>,
      ),
    );
    const sendTab = [...box.querySelectorAll<HTMLButtonElement>('.m-form [role=tab]')].find((b) => b.textContent === 'Send');
    expect(sendTab).toBeDefined();
    act(() => sendTab!.click());
    expect(box.querySelector('.m-line input[placeholder^="0x"]')).not.toBeNull();
    // Now plug.pay.here finishes loading (as happens under slow network conditions).
    act(() => {
      here = { is: 'known', value: true, at: 1 };
      heard.forEach((tell) => tell());
    });
    // The address form stays instead of being replaced by GlassPay ("Their @handle").
    expect(box.querySelector('.m-line input[placeholder^="0x"]')).not.toBeNull();
    expect(box.querySelector('input[placeholder="Their @handle"]')).toBeNull();
    expect([...box.querySelectorAll('button')].some((b) => b.textContent === 'Pay by name')).toBe(true);
    // Switching away and back once People is already known opens Pay by name as usual.
    const moveTab = [...box.querySelectorAll<HTMLButtonElement>('.m-form [role=tab]')].find((b) =>
      /^(Move|Withdraw)$/.test(b.textContent ?? ''),
    );
    act(() => moveTab!.click());
    const peopleTab = [...box.querySelectorAll<HTMLButtonElement>('.m-form [role=tab]')].find((b) => b.textContent === 'People');
    expect(peopleTab).toBeDefined();
    act(() => peopleTab!.click());
    expect(box.querySelector('input[placeholder="Their @handle"]')).not.toBeNull();
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});
