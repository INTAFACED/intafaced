// @vitest-environment happy-dom
/** Safe money UI wiring behind the off-by-default `one-line` switch: unified Money pane, "Leave it" first, and slower Hold only on safe-money dips. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { billAsked } from '../../base/bill-asked.ts';
import { ONE_LINE_STORAGE_KEY } from '../../base/one-line.ts';
import { safeShortWords } from '../../base/safe-short.ts';
import { still } from '../../base/still.ts';
import { createSafeMoneyRemote, type SafeMoneyRecord } from '../../live/lines/safe/remote.ts';
import type { Answer, Store } from '../../live/store.ts';
import type { ApiClient } from '../../../shared/api.ts';
import type { Bill, Live, Market, Plug, Who } from '../../plug.ts';
import type { Leaving } from '../../plug/waits.ts';
import type { Line } from '../../plug/lines.ts';
import type { Money, MoneyDraft, MoneyPreview, MoneyReviewed, Place, Way } from '../../plug/money.ts';
import {
  SAFE_DIP_AFTER_LOSS_HOLD_MS,
  SAFE_DIP_HOLD_MS,
  SAFE_NORMAL_HOLD_MS,
  type SafeMoneyPart,
  type SafeMoneySetting,
  type SafeMoneyStatus,
  type SafeMoveCheck,
} from '../../plug/safe-money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Done } from '../columns/sure.tsx';
import { Opens } from '../phone/opens.ts';
import { PhoneBills } from '../phone/room-money.tsx';
import { PhoneSureMoney } from '../phone/sure.tsx';
import { BillsPane } from './money-bills.tsx';
import { Form, Review, type Till } from './money-form.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => still<T>({ is: 'known', value, at: 0 });

const WAYS: readonly Way[] = [
  partial<Way>({
    id: 'w-t',
    from: 'wallet',
    to: 'trading',
    asset: 'USDC',
    most: '2500',
    least: '5',
    fee: '0',
    feeWords: 'Free',
    takes: 30,
    needs: ['signature'],
    legs: 1,
    off: null,
    dangers: [],
  }),
  partial<Way>({
    id: 't-w',
    from: 'trading',
    to: 'wallet',
    asset: 'USDC',
    most: '5000',
    least: '2',
    fee: '1',
    feeWords: '1 USDC to Hyperliquid',
    takes: 60,
    needs: ['signature'],
    legs: 1,
    off: null,
    dangers: [],
  }),
];

const PLACES: readonly Place[] = [
  partial<Place>({
    where: 'wallet',
    name: 'Your wallet',
    keptBy: 'Only you',
    value: '2500',
    mayLeave: '2500',
    stuck: [],
    read: 'known',
    at: 0,
  }),
  partial<Place>({
    where: 'trading',
    name: 'Trading',
    keptBy: 'Hyperliquid',
    value: '5000',
    mayLeave: '5000',
    stuck: [],
    read: 'known',
    at: 0,
  }),
];

function makePlug(over: {
  status?: SafeMoneyStatus;
  line?: Line | null;
  checkMove?: (d: MoneyDraft | null) => SafeMoveCheck;
  setTarget?: (a: string | null) => boolean;
  bills?: readonly Bill[];
}): { plug: Plug; open: ReturnType<typeof vi.fn<House['open']>>; setTarget: ReturnType<typeof vi.fn> } {
  const open = vi.fn<House['open']>();
  const setTarget = vi.fn(over.setTarget ?? (() => true));
  const preview: MoneyPreview = partial<MoneyPreview>({
    problems: [],
    way: WAYS[0]!,
    amount: '1000',
    fee: '0',
    arrives: '1000',
    takes: 30,
    from: { before: '2500', after: '1500' },
    to: { before: '5000', after: '6000' },
    risk: null,
  });
  const money = partial<Money>({
    ways: live(WAYS),
    places: live(PLACES),
    gaps: live([]),
    people: live([]),
    moves: live([]),
    preview: (d) => ({ ...preview, amount: d.amount === 'all' ? '1000' : d.amount, arrives: d.amount === 'all' ? '1000' : d.amount }),
    review: async (d) =>
      partial<MoneyReviewed>({
        id: 'rev-1',
        until: Date.now() + 60_000,
        preview: { ...preview, amount: d.amount === 'all' ? '1000' : d.amount, arrives: d.amount === 'all' ? '1000' : d.amount },
        words: 'Move $1,000 from your wallet to trading.',
        steps: ['Sign in your wallet'],
        must: [],
      }),
    send: async () => ({ result: 'accepted', move: 'move-1' }),
  });
  const defaultStatus: SafeMoneyStatus = over.status ?? {
    configured: false,
    target: null,
    explicitTarget: null,
    suggestedFromBills: null,
    billsTotal: '0',
    extraCushion: '0',
    outsideSafe: '0',
    inTransitToSafe: '0',
    shortfall: null,
    covered: false,
    singleBalanceExchange: false,
    maxSafeWithdraw: '5000',
    moveOffer: null,
    unknownReason: null,
  };
  const safeMoney: SafeMoneyPart = {
    setting: live<SafeMoneySetting>({ target: defaultStatus.explicitTarget, updatedAt: null, winHandledAt: null }),
    status: live(defaultStatus),
    line: live(over.line ?? null),
    setTarget,
    checkMove:
      over.checkMove ??
      (() => ({
        is: 'clear',
        dipAmount: null,
        outsideBefore: '2500',
        outsideAfter: '2500',
        afterLoss: false,
        holdMs: SAFE_NORMAL_HOLD_MS,
        line: null,
        why: null,
      })),
    dismiss: vi.fn(),
    markWinHandled: vi.fn(),
  };
  const plug = partial<Plug>({
    mode: 'test',
    who: live<Who>({ as: 'person', name: 'Trader', blocked: null }),
    bills: Object.assign(live<readonly Bill[]>(over.bills ?? []), { set: vi.fn() }),
    holdings: live([]),
    positions: live([]),
    account: live(partial({ equity: '5000', free: '5000', withdrawable: '5000', marginUsed: '0', openProfit: '0' })),
    markets: live([]),
    money,
    safeMoney,
  });
  return { plug, open, setTarget };
}

describe('SAFE MONEY UI wiring (gated behind one-line)', () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    box = document.createElement('div');
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    localStorage.clear();
    vi.useRealTimers();
  });

  const render = async (plug: Plug, open: ReturnType<typeof vi.fn<House['open']>>, node: JSX.Element) => {
    await act(async () => {
      root.render(<HouseIs.Provider value={partial<House>({ plug, open })}>{node}</HouseIs.Provider>);
    });
  };

  it('keeps BillsPane 100% unchanged when one-line switch is OFF (default) and still surfaces save errors', async () => {
    const { plug, open } = makePlug({});
    await render(plug, open, <BillsPane />);
    expect(box.textContent).toContain('Upcoming bills');
    expect(box.textContent).not.toContain('Keep out of trading');
    expect(box.textContent).not.toContain('Safe money');

    // S3: With one-line OFF, a failed bill save MUST still show its error instead of failing silently.
    plug.safeMoney = {
      ...plug.safeMoney!,
      saveError: live<string | null>('Could not save right now. Check your connection and try again.'),
    };
    await render(plug, open, <BillsPane />);
    expect(box.textContent).toContain('Could not save right now. Check your connection and try again.');
  });

  it('mounts BillsPane with real createSafeMoneyRemote saveError without crashing useSyncExternalStore (B1)', async () => {
    localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
    const userStore: Store<string | null> = { read: () => '11111111-1111-4111-8111-111111111111', watch: () => () => {} };
    const recStore: Store<Answer<SafeMoneyRecord>> = {
      read: () => ({ value: { version: 1, value: null }, at: 1 }),
      watch: () => () => {},
    };
    const remote = createSafeMoneyRemote({
      api: () => partial<ApiClient>({ call: vi.fn(async () => ({ ok: true as const, data: {} })) as ApiClient['call'] }),
      userId: userStore,
      read: () => recStore,
      again: () => undefined,
      legacyBox: null,
      shared: () => ({ tellOtherTabs: () => undefined, leave: () => undefined }),
    });
    // Snapshot reference MUST be stable across reads so React useSyncExternalStore never loops!
    expect(remote.saveError.read()).toBe(remote.saveError.read());
    const { plug, open } = makePlug({});
    plug.bills = remote.bills;
    plug.safeMoney = {
      ...plug.safeMoney!,
      setting: remote.store,
      saveError: remote.saveError,
      retry: remote.retry,
    };
    await render(plug, open, <BillsPane />);
    expect(box.textContent).toContain('Safe money');
    expect(box.textContent).toContain('Keep out of trading');
  });

  it('renders unified Safe money + Upcoming bills pane when one-line is ON and opens review on Move click', async () => {
    localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
    const moveDraft: MoneyDraft = { do: 'move', asset: 'USDC', amount: '1001', from: 'trading', to: 'wallet' };
    const { plug, open } = makePlug({
      status: {
        configured: true,
        target: '2500',
        explicitTarget: '2500',
        suggestedFromBills: '2000',
        billsTotal: '2000',
        extraCushion: '500',
        outsideSafe: '1500',
        inTransitToSafe: '0',
        shortfall: '1000',
        covered: false,
        singleBalanceExchange: true,
        maxSafeWithdraw: '5000',
        moveOffer: { amount: '1001', fee: '1', arrives: '1000', draft: moveDraft, coversAll: true },
        unknownReason: null,
      },
      bills: [{ id: 'rent', name: 'Rent', amount: '2000', dueDays: 4 }],
    });

    await render(plug, open, <BillsPane />);
    expect(box.textContent).toContain('Safe money');
    expect(box.textContent).toContain('Upcoming bills');
    expect(box.textContent).toContain('Rent');
    expect(box.textContent).toContain('has left the exchange');
    expect(box.textContent).toContain('Money in trading can be lost, so it never counts as safe.');
    expect(box.textContent).toContain('Needs your wallet signature.');

    const moveBtn = [...box.querySelectorAll('button')].find((b) => b.textContent?.includes('Move $1,001 out'));
    expect(moveBtn).toBeDefined();
    await act(async () => moveBtn!.click());
    expect(open).toHaveBeenCalledWith('home', 0, 'go', { k: 'suremoney', draft: moveDraft }, true);
  });

  // Catches: where Pay yourself keeps the bills, a rent can only be reserved from Spending, and whoever has all their money in trading can't note one.
  it('lets a bill be noted where Pay yourself keeps them', async () => {
    localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
    const { plug, open } = makePlug({});
    const set = vi.fn();
    const managed = partial<Plug>({
      ...plug,
      mode: 'practice',
      editPayday: vi.fn(),
      readPayHistory: vi.fn(),
      payPlan: live({ weekly: true, moves: [], rule: null, bills: [] }),
      bills: { ...live<readonly Bill[]>([]), set },
    });
    await render(managed, open, <BillsPane />);
    expect(box.textContent).toContain('Review bills and reminders in Pay yourself.');
    const press = (name: string) => [...box.querySelectorAll('button')].find((one) => one.textContent === name)!;
    await act(async () => press('+ Add reminder').click());
    const write = async (at: string, value: string) =>
      act(async () => {
        const input = box.querySelector<HTMLInputElement>(at)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    await write('input[placeholder="Rent on the 1st"]', 'Rent');
    await write('input[placeholder="2500"]', '4800');
    await act(async () => press('Save reminder').click());
    expect(set).toHaveBeenCalledWith([expect.objectContaining({ name: 'Rent', amount: '4800', dueDays: 7 })]);
  });

  // Catches: a bill told to Search that Money opens without, or that still lies there for whoever comes later.
  it('opens the form with what Search was told, once, and saves nothing by itself', async () => {
    localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
    const { plug, open } = makePlug({});
    const set = vi.fn();
    billAsked.set({ name: 'Rent', amount: '9500', days: '2' });
    await render(partial<Plug>({ ...plug, bills: { ...live<readonly Bill[]>([]), set } }), open, <BillsPane />);
    const values = () => [...box.querySelectorAll<HTMLInputElement>('.mb-form input')].slice(-3).map((one) => one.value);
    expect(values()).toEqual(['Rent', '9500', '2']);
    expect([billAsked.read(), set.mock.calls.length]).toEqual([null, 0]);
    // Another one while it stands open: the sum that isn't said again stays as it was written.
    await act(async () => billAsked.set({ name: 'Phone', days: '' }));
    expect(values()).toEqual(['Phone', '9500', '']);
  });

  it('shows WORDS start copy with dimmed Keep separate when unset, honest unread when offline, shortfall when all in trading, and "All of it" when covered', async () => {
    localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
    const unset = makePlug({});
    await render(unset.plug, unset.open, <BillsPane />);
    expect(box.textContent).toContain('Keep out of trading');
    expect(box.textContent).toContain('Add a bill and its amount counts as safe money until it’s paid.');
    expect(box.querySelector('.ms-input em')?.textContent).toBe('$');
    const input = box.querySelector<HTMLInputElement>('.ms-input input');
    expect(input?.placeholder).toBe('');
    const saveBtn = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Keep separate') as HTMLButtonElement | undefined;
    expect(saveBtn?.disabled).toBe(true);

    // Offline / unread -> says honestly it can't be read, NEVER shows the empty unset form!
    const retry = vi.fn();
    const offline = makePlug({});
    offline.plug.safeMoney = {
      ...offline.plug.safeMoney!,
      status: still({ is: 'unknown', why: 'Your safe money and bills can’t be read right now.' }),
      retry,
    };
    await render(offline.plug, offline.open, <BillsPane />);
    expect(box.textContent).toContain('Your safe money and bills can’t be read right now.');
    expect(box.textContent).not.toContain('Keep out of trading');
    const retryBtn = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Try again');
    expect(retryBtn).toBeDefined();
    await act(async () => retryBtn!.click());
    expect(retry).toHaveBeenCalledTimes(1);

    // All $2,500 still in trading -> "$2,500 of it is still in trading." + [Move $2,501 out]
    const moveDraft: MoneyDraft = { do: 'move', asset: 'USDC', amount: '2501', from: 'trading', to: 'wallet' };
    const missing = makePlug({
      status: {
        configured: true,
        target: '2500',
        explicitTarget: '2500',
        suggestedFromBills: null,
        billsTotal: '0',
        extraCushion: '2500',
        outsideSafe: '0',
        inTransitToSafe: '0',
        shortfall: '2500',
        covered: false,
        singleBalanceExchange: false,
        maxSafeWithdraw: '5000',
        moveOffer: { amount: '2501', fee: '1', arrives: '2500', draft: moveDraft, coversAll: true },
        unknownReason: null,
      },
    });
    await render(missing.plug, missing.open, <BillsPane />);
    expect(box.textContent).toContain('$2,500 of it is still in trading.');
    expect(box.textContent).toContain('Move $2,501 out');

    // Cap MUST NOT say "$2,500 of it is still in trading." when trading is empty ($0) or money is already on its way out!
    const emptyTradingStatus: SafeMoneyStatus = {
      configured: true,
      target: '2500',
      explicitTarget: '2500',
      suggestedFromBills: null,
      billsTotal: '0',
      extraCushion: '2500',
      outsideSafe: '0',
      inTransitToSafe: '0',
      shortfall: '2500',
      covered: false,
      singleBalanceExchange: false,
      maxSafeWithdraw: '0',
      moveOffer: null,
      unknownReason: null,
    };
    const emptyTrading = makePlug({ status: emptyTradingStatus });
    emptyTrading.plug.account = live(
      partial({ equity: '0', inTrading: '0', free: '0', withdrawable: '0', marginUsed: '0', openProfit: '0' }),
    );
    await render(emptyTrading.plug, emptyTrading.open, <BillsPane />);
    expect(box.textContent).not.toContain('still in trading');
    expect(box.textContent).toContain('$0 is outside trading');
    expect(box.textContent).toContain('$2,500 short');

    // Catches: "$2,500.50 short" here beside "$2,500.5 short" in the answer to "Am I safe?" (#19786).
    for (const shortfall of ['2500.5', '0.1', '8000']) {
      const some = makePlug({ status: { ...emptyTradingStatus, shortfall } });
      some.plug.account = emptyTrading.plug.account;
      await render(some.plug, some.open, <BillsPane />);
      const drawn = /— (\S+) short/.exec(box.textContent!)?.[1];
      expect(safeShortWords({ ...emptyTradingStatus, shortfall }, false)).toBe(`Your safe money is ${drawn} short`);
    }
    // Catches: "$4,323.49 short" here, "$4,323.50 short" on Home and "$4,323.50 arrives" in the move under it (#22952).
    const move = {
      amount: '4324.5',
      fee: '1',
      arrives: '4323.5',
      draft: partial<MoneyDraft & { do: 'move' }>({ do: 'move' }),
      coversAll: true,
    };
    const fraction = { ...emptyTradingStatus, target: '8000', explicitTarget: '8000', shortfall: '4323.493706', moveOffer: move };
    const wallet = { outsideSafe: '3676.506294', outsideCents: '3676.51' };
    const cent = makePlug({ status: { ...fraction, ...wallet } });
    for (const phone of [false, true]) {
      await render(cent.plug, cent.open, phone ? <PhoneBills /> : <BillsPane />);
      expect(box.textContent, phone ? 'phone' : 'laptop').toMatch(
        /\$3,676\.51 is outside trading — \$4,323\.50 short\..*\$4,323\.50 arrives/,
      );
    }
    expect(safeShortWords(fraction, false)).toBe('Your safe money is $4,323.50 short');

    // Covered -> "All of it is outside trading." + win sentence without repeating the button
    const covered = makePlug({
      status: {
        configured: true,
        target: '2500',
        explicitTarget: '2500',
        suggestedFromBills: null,
        billsTotal: '0',
        extraCushion: '2500',
        outsideSafe: '2500',
        inTransitToSafe: '0',
        shortfall: '0',
        covered: true,
        singleBalanceExchange: false,
        maxSafeWithdraw: '5000',
        moveOffer: null,
        unknownReason: null,
      },
      line: {
        id: 'win:2026-12-26',
        moment: 'win',
        urgency: 'win',
        words: 'You made $900. A third of it can stay safe.',
        button: 'Move $300',
        press: { do: 'move', asset: 'USDC', amount: '300', from: 'trading', to: 'wallet' },
        stake: '300',
        until: null,
      },
    });
    await render(covered.plug, covered.open, <BillsPane />);
    expect(box.textContent).toContain('All of it is outside trading.');
    expect(box.textContent).toContain('You made $900. A third of it can stay safe.');
    expect(box.textContent).toContain('Move $300');

    // Unconfigured (no safe-money target set yet) -> still surfaces the post-win offer right below the setup form.
    const unconfiguredWin = makePlug({
      status: {
        configured: false,
        target: null,
        explicitTarget: null,
        suggestedFromBills: null,
        billsTotal: '0',
        extraCushion: '0',
        outsideSafe: '0',
        inTransitToSafe: '0',
        shortfall: null,
        covered: false,
        singleBalanceExchange: false,
        maxSafeWithdraw: '5000',
        moveOffer: null,
        unknownReason: null,
      },
      line: {
        id: 'win:2026-12-26',
        moment: 'win',
        urgency: 'win',
        words: 'Move $300 of your $900 profit from trading to your wallet?',
        button: 'Move $300',
        press: { do: 'move', asset: 'USDC', amount: '300', from: 'trading', to: 'wallet' },
        stake: '300',
        until: null,
      },
    });
    await render(unconfiguredWin.plug, unconfiguredWin.open, <BillsPane />);
    expect(box.textContent).toContain('Move $300 of your $900 profit from trading to your wallet?');
    const unconfiguredMoveBtn = [...box.querySelectorAll('button')].find((b) => b.textContent?.includes('Move $300'));
    expect(unconfiguredMoveBtn).toBeDefined();
    await act(async () => unconfiguredMoveBtn?.click());
    expect(unconfiguredWin.open).toHaveBeenCalledWith(
      'home',
      0,
      'go',
      { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: '300', from: 'trading', to: 'wallet' } },
      true,
    );
  });

  it('shows the win offer in Done right after closing a winning trade (Phone & Glass receipt)', async () => {
    localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
    const winDraft: MoneyDraft = { do: 'move', asset: 'USDC', amount: '300', from: 'trading', to: 'wallet' };
    const { plug, open } = makePlug({
      line: {
        id: 'win:2026-12-26',
        moment: 'win',
        urgency: 'win',
        words: 'You made $900. A third of it can stay safe.',
        button: 'Move $300',
        press: winDraft,
        stake: '300',
        until: null,
      },
    });
    const fullPlug: Plug = {
      ...plug,
      markets: live([
        partial<Market>({ id: 'BTC-PERP', base: 'BTC', name: 'Bitcoin', kind: 'perp', priceStep: () => '1', sizeStep: '0.001' }),
      ]),
      positions: live([]),
      dangers: live([]),
      orders: live([]),
      fills: live([]),
      holds: live([]),
      trades: live([]),
      quotes: live({}),
      events: live([]),
      past: live([]),
      leaving: live(partial<Leaving>({ words: 'Nothing waits.' })),
    };
    await render(
      fullPlug,
      open,
      <Done
        draft={{ do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' }}
        out={{ result: 'accepted', orders: ['ord-1'], protected: true, filled: '0.1', price: '99000', earned: '900' }}
        words="Closed BTC long."
      />,
    );
    expect(box.textContent).toContain('You made $900. A third of it can stay safe.');
    const winBtn = [...box.querySelectorAll('button')].find((b) => b.textContent?.includes('Move $300'));
    expect(winBtn).toBeDefined();
    await act(async () => winBtn!.click());
    expect(open).toHaveBeenCalledWith('home', 0, 'safe-win', { k: 'suremoney', draft: winDraft }, true);
  });

  it('shows calm dip sentence with "Leave it" as the FIRST button in MoveForm and never blocks going on', async () => {
    localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
    const dipLine: Line = {
      id: 'loss:dip:1000',
      moment: 'loss',
      urgency: 'safe-money',
      words: 'This $1,000 is from your safe money. Still move it to trading?',
      button: 'Leave it',
      press: { open: 'dismiss' },
      stake: '1000',
      until: null,
    };
    const { plug, open } = makePlug({
      checkMove: () => ({
        is: 'dip',
        dipAmount: '1000',
        outsideBefore: '2500',
        outsideAfter: '1500',
        afterLoss: false,
        holdMs: SAFE_DIP_HOLD_MS,
        line: dipLine,
        why: null,
      }),
    });
    const set = vi.fn();
    const till: Till = { mode: 'move', from: 'wallet', to: 'trading', text: '1000', asset: 'USDC', who: null, note: '', pay: 'wallet' };
    await render(plug, open, <Form t={till} set={set} />);

    const dipBox = box.querySelector('.m-safe-dip');
    expect(dipBox?.textContent).toContain('This $1,000 is from your safe money. Still move it to trading?');
    const buttons = [...dipBox!.querySelectorAll('button')];
    expect(buttons[0]?.textContent).toBe('Leave it');
    expect(buttons[0]?.classList.contains('m-go')).toBe(true);
    expect(buttons[1]?.textContent).toBe('Still move');
    expect(buttons[1]?.classList.contains('m-quiet')).toBe(true);

    // First button clears the move calmly.
    await act(async () => buttons[0]!.click());
    expect(set).toHaveBeenCalledWith({ text: '' });

    // Second button still opens usual review (never blocks).
    await act(async () => buttons[1]!.click());
    expect(open).toHaveBeenCalledWith(
      'home',
      0,
      'go',
      { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: '1000', from: 'wallet', to: 'trading' } },
      true,
    );
  });

  it('slows Hold on safe-money dips in Desktop & Phone Review and NEVER slows withdrawals', async () => {
    vi.useFakeTimers();
    localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
    const dipLine: Line = {
      id: 'loss:dip:1000',
      moment: 'loss',
      urgency: 'safe-money',
      words: 'This $1,000 is from your safe money. Still move it to trading?',
      button: 'Leave it',
      press: { open: 'dismiss' },
      stake: '1000',
      until: null,
    };
    const { plug, open } = makePlug({
      checkMove: (d) =>
        d && d.do === 'move' && d.to === 'trading'
          ? {
              is: 'dip',
              dipAmount: '1000',
              outsideBefore: '2500',
              outsideAfter: '1500',
              afterLoss: true,
              holdMs: SAFE_DIP_AFTER_LOSS_HOLD_MS,
              line: dipLine,
              why: null,
            }
          : {
              is: 'clear',
              dipAmount: null,
              outsideBefore: '2500',
              outsideAfter: '2500',
              afterLoss: false,
              holdMs: SAFE_NORMAL_HOLD_MS,
              line: null,
              why: null,
            },
    });

    // Desktop Review on deposit dip -> "Leave it" first, leave callback works.
    const leave = vi.fn();
    await render(plug, open, <Review draft={{ do: 'move', asset: 'USDC', amount: '1000', from: 'wallet', to: 'trading' }} leave={leave} />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
    const leaveBtn = box.querySelector<HTMLButtonElement>('.m-safe-dip .m-leave');
    expect(leaveBtn?.textContent).toBe('Leave it');
    await act(async () => leaveBtn!.click());
    expect(leave).toHaveBeenCalledTimes(1);

    // Desktop Review on withdrawal -> NO safe-money dip block!
    await render(plug, open, <Review draft={{ do: 'move', asset: 'USDC', amount: '1000', from: 'trading', to: 'wallet' }} leave={leave} />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
    expect(box.querySelector('.m-safe-dip')).toBeNull();

    // Phone Review on deposit dip -> "Leave it" first button present!
    const phoneOpen = vi.fn();
    await act(async () => {
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, open })}>
          <Opens.Provider value={phoneOpen}>
            <PhoneSureMoney draft={{ do: 'move', asset: 'USDC', amount: '1000', from: 'wallet', to: 'trading' }} at={1} />
          </Opens.Provider>
        </HouseIs.Provider>,
      );
    });
    await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
    const phoneLeave = box.querySelector('.ph-safe-dip .ph-leave');
    expect(phoneLeave?.textContent).toBe('Leave it');
    expect(phoneLeave?.classList.contains('go')).toBe(true);
  });
});
