// @vitest-environment happy-dom
/** Where somebody stands who works the ideas page by keyboard or with a screen reader, after each press that opens something. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import type { Known, Plug } from '../../plug.ts';
import type { AlonePart, AloneRun } from '../../plug/alone.ts';
import type { LabIdea, LabPart, LabRow, LabTest } from '../../plug/lab.ts';
import { LabRoom } from './index.tsx';
import { LabPhone } from './phone.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const LOADING = still<never>({ is: 'loading' });
const CANDLES = { ...LOADING, older: async (): Promise<boolean> => false };

const IDEAS = ['one', 'two'].map((id) =>
  partial<LabIdea>({
    id,
    name: `idea ${id}`,
    coin: 'BTC',
    kept: { from: 0, until: 1, state: 'none', openedAt: null },
    tries: { idea: 1, market: 1, elsewhere: 0 },
  }),
);
const rowsOf = (idea: string): LabRow[] => [
  partial<LabRow>({
    id: `test ${idea}`,
    kind: 'try',
    nr: 1,
    name: `idea ${idea}`,
    state: 'done',
    netPercent: null,
    verdict: null,
    apart: [],
  }),
];
const testOf = (id: string): LabTest =>
  partial<LabTest>({
    id,
    idea: id.slice(5),
    name: `idea ${id.slice(5)}`,
    coin: 'BTC',
    kind: 'try',
    words: null,
    apart: [],
    numbers: [],
    from: 0,
    until: 1,
    state: { is: 'failed', words: 'No.', ours: false },
  });
const RUN = partial<AloneRun>({
  id: 'run',
  name: 'at work',
  coin: 'BTC',
  candleMs: 60_000,
  state: 'over',
  closing: false,
  leaving: false,
  holds: [],
  each: '100',
  stop: '1',
  test: 'test one',
  limits: { open: '100', times: '1', day: '20', total: '100' },
  made: null,
  inAll: null,
  worth: null,
  permission: null,
  ends: null,
  needsThem: false,
  unread: true,
  began: 1,
  ended: 2,
  why: null,
  signals: [],
  log: [],
});

let root: Root, box: HTMLElement, opened: Map<string, (now: Known<LabTest>) => void>;
beforeEach(() => {
  opened = new Map();
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await act(async () => root.unmount());
  box.remove();
});
/** A test that is still read when it is opened, as every one is the first time. */
function slowly(id: string): ReturnType<LabPart['test']> {
  let now: Known<LabTest> = { is: 'loading' };
  const told = new Set<() => void>();
  opened.set(id, (next) => ((now = next), told.forEach((one) => one())));
  return { read: () => now, watch: (tell) => (told.add(tell), () => void told.delete(tell)) };
}
const plug = (): Plug => {
  const tests = new Map<string, ReturnType<LabPart['test']>>();
  return partial<Plug>({
    who: LOADING,
    account: LOADING,
    markets: LOADING,
    candles: () => CANDLES,
    lab: partial<LabPart>({
      waits: LOADING,
      goes: LOADING,
      unfinished: LOADING,
      turn: LOADING,
      ideas: still(known(IDEAS)),
      tests: (idea) => still(known(rowsOf(idea))),
      test: (id) => tests.get(id) ?? tests.set(id, slowly(id)).get(id)!,
      elsewhere: () => LOADING,
      carry: () => {},
      carried: () => '',
    }),
    alone: partial<AlonePart>({ may: LOADING, now: LOADING, runs: still(known([RUN])), result: () => LOADING, begun: () => null }),
  });
};
const press = (words: string): Promise<void> =>
  act(async () => {
    const one = [...box.querySelectorAll('button')].find((each) => each.textContent!.includes(words))!;
    one.focus();
    one.click();
  });
const comes = (id: string): Promise<void> => act(async () => opened.get(id)!(known(testOf(id))));
const stands = (): string => `${document.activeElement!.tagName} ${document.activeElement!.textContent}`;

for (const size of ['laptop', 'phone'] as const) {
  // Catches: a press that opens an idea, its test or the page before it, and leaves the focus on the body, at the top of the whole app.
  it(`puts the focus on the heading of what a press opened (${size})`, async () => {
    if (size === 'phone') vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const all = plug(),
      nothing = (): void => {};
    await act(async () =>
      root.render(size === 'phone' ? <LabPhone plug={all} back={nothing} door={nothing} /> : <LabRoom plug={all} door={nothing} />),
    );
    await press('idea one');
    expect(stands()).toBe('H2 Going through every day…');
    await comes('test one');
    expect(stands()).toBe('H2 There is no answer.');
    // The list stands beside an answer too, and the line that was pressed stays in it.
    await press('idea two');
    await comes('test two');
    expect(stands()).toBe('H2 There is no answer.');
    await press('idea one');
    expect(stands()).toBe('H2 There is no answer.');

    await press('New idea');
    const first = size === 'phone' ? 'H2 Test an idea' : 'TEXTAREA ';
    expect(stands()).toBe(first);
    await press('at work');
    expect(stands()).toBe('H2 What it made can’t be read right now.');
    await press('Back');
    expect(stands()).toBe(first);
    await press('at work');
    await press('See its test');
    expect(stands()).toBe('H2 There is no answer.');
  });
}

// Catches: an answer that comes while somebody is somewhere else already, and takes them away from there.
it('leaves the focus where somebody went while the answer was on its way', async () => {
  const all = plug();
  await act(async () => root.render(<LabRoom plug={all} door={() => {}} />));
  await press('idea one');
  const away = [...box.querySelectorAll('button')].find((each) => each.textContent!.includes('idea two'))!;
  await act(async () => away.focus());
  await comes('test one');
  expect(document.activeElement).toBe(away);
});
