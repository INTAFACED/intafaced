// @vitest-environment happy-dom
/** The bar that moves a past desk. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Known, Live, Market, Plug, Preview, Quote, Step } from '../../../plug.ts';
import type { PastCandle, PastPart } from '../../../plug/past.ts';
import { lasts } from '../chart/steps.ts';
import { usePast } from './now.ts';
import { Past } from './Past.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const H = 3_600_000,
  AT = Date.UTC(2026, 11, 1, 8);
const page = (step: Step, before: number): readonly PastCandle[] =>
  Array.from({ length: 720 }, (_, i) => ({
    t: (Math.ceil(before / lasts(step)) - 720 + i) * lasts(step),
    o: '5',
    h: '6',
    l: '4',
    c: '5',
    v: '1',
  }));

const realOf = (longAgo: PastPart): Plug =>
  partial<Plug>({
    longAgo,
    who: live({ as: 'person', name: 'TEST', blocked: null }),
    markets: live([
      partial<Market>({ id: 'BTC-PERP', base: 'BTC', priceStep: () => '1', sizeStep: '1', open: true, kind: 'perp', group: 'crypto' }),
    ]),
    quotes: live({}),
    quote: () => live(partial<Quote>({ mark: '5' })),
    preview: () => partial<Preview>({ fee: null }),
    watchlist: { ...live([]), set() {} },
    positions: live([]),
  });

it('takes the step that was chosen last, and a press whose candles come late still counts once', async () => {
  // Catches: minutes that answer after four hours were chosen and take their place, and a press that did nothing at all.
  const waits: (() => void)[] = [],
    longAgo: PastPart = {
      page: (_, step, before) =>
        step === '1m' ? new Promise((done) => waits.push(() => done(page(step, before)))) : Promise.resolve(page(step, before)),
    },
    real = realOf(longAgo),
    from = { market: 'BTC-PERP', iv: '1h', at: AT } as const,
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  let at = (): number => 0;
  const Top = () => {
    const past = usePast()!;
    at = () => past.desk.tape.at;
    return <past.Bar now={past} />;
  };
  await act(async () =>
    root.render(
      <Past real={real} from={from}>
        {() => <Top />}
      </Past>,
    ),
  );
  const step = box.querySelector<HTMLSelectElement>('select[aria-label="How far one step goes"]')!,
    take = (to: Step) =>
      act(async () => {
        step.value = to;
        step.dispatchEvent(new Event('change', { bubbles: true }));
      });
  await take('1m');
  await take('4h');
  const on = (): Promise<void> => act(async () => box.querySelector<HTMLElement>('[aria-label="One candle on"]')!.click());
  await act(async () => void waits.splice(0).forEach((go) => go()));
  expect(step.value).toBe('4h');
  await on();
  expect(at()).toBe(AT + 4 * H);
  // The next four hours of minutes aren't here yet. The press waits for them and is not lost.
  await on();
  expect(at()).toBe(AT + 4 * H);
  for (let i = 0; i < 4; i++) await act(async () => void waits.splice(0).forEach((go) => go()));
  expect(at()).toBe(AT + 8 * H);
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});

it('a chart of weeks says that it steps by weeks', async () => {
  // Catches: a list without the step the desk uses, which then shows its first line, one minute, while a press goes a week on.
  const from = { market: 'BTC-PERP', iv: '1w', at: Date.UTC(2026, 10, 30) } as const,
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  let at = (): number => 0;
  const Top = () => {
    const past = usePast()!;
    at = () => past.desk.tape.at;
    return <past.Bar now={past} />;
  };
  await act(async () =>
    root.render(
      <Past real={realOf({ page: (_, step, before) => Promise.resolve(page(step, before)) })} from={from}>
        {() => <Top />}
      </Past>,
    ),
  );
  expect(box.querySelector<HTMLSelectElement>('select[aria-label="How far one step goes"]')!.value).toBe('1w');
  await act(async () => box.querySelector<HTMLElement>('[aria-label="One candle on"]')!.click());
  expect(at()).toBe(from.at + 7 * 24 * H);
  await act(async () => root.unmount());
});
