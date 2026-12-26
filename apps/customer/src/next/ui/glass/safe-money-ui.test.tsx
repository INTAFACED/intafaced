// @vitest-environment happy-dom
/** Safe money UI wiring behind the off-by-default `one-line` switch: unified Money pane, "Leave it" first, and slower Hold only on safe-money dips. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ONE_LINE_STORAGE_KEY } from '../../base/one-line.ts';
import { still } from '../../base/still.ts';
import type { Bill, Live, Plug, Who } from '../../plug.ts';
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
import { Opens } from '../phone/opens.ts';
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

  it('keeps BillsPane 100% unchanged when one-line switch is OFF (default)', async () => {
    const { plug, open } = makePlug({});
    await render(plug, open, <BillsPane />);
    expect(box.textContent).toContain('Upcoming bills');
    expect(box.textContent).not.toContain('How much money must stay safe?');
    expect(box.textContent).not.toContain('Safe money');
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

    const moveBtn = [...box.querySelectorAll('button')].find((b) => b.textContent?.includes('Move $1,001'));
    expect(moveBtn).toBeDefined();
    await act(async () => moveBtn!.click());
    expect(open).toHaveBeenCalledWith('home', 0, 'go', { k: 'suremoney', draft: moveDraft }, true);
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
    expect(buttons[1]?.textContent).toBe('Still move');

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
    expect(box.querySelector('.ph-safe-dip .ph-leave')?.textContent).toBe('Leave it');
  });
});
