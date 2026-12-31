// @vitest-environment happy-dom
/** What a press in the room takes from another idea, and what it adds to somebody's own words. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import type { Known, Plug } from '../../plug.ts';
import type { AlonePart } from '../../plug/alone.ts';
import type { LabAnswer, LabDraft, LabIdea, LabNo, LabPart, LabStarted } from '../../plug/lab.ts';
import { LabRoom } from './index.tsx';
import { LabPhone } from './phone.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const LOADING = still<never>({ is: 'loading' });
const CANDLES = { ...LOADING, older: async (): Promise<boolean> => false };

const WORDS = 'buy BTC when it falls 5% in a day, sell when it is up 3%';
const DRAFT = partial<LabDraft>({
  id: 'draft',
  name: 'x',
  coin: 'BTC',
  step: '1h',
  says: ['Buy.'],
  notes: [],
  assumed: [],
  part: '100',
  rates: null,
  money: '1000',
  isMoneyNamed: false,
  from: 0,
  until: 1,
  cannot: null,
});
const OLDER = partial<LabIdea>({
  id: 'older',
  name: 'the older idea',
  coin: 'BTC',
  kept: { from: Date.UTC(2026, 9, 29), until: Date.UTC(2026, 11, 29), state: 'closed', openedAt: null },
  tries: { idea: 1, market: 1, elsewhere: 0 },
});

let root: Root, box: HTMLElement;
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
});
const named = (words: string) => [...box.querySelectorAll('button')].find((one) => one.textContent === words);
const press = (words: string): Promise<void> => act(async () => named(words)!.click());
const room = (part: Partial<LabPart>, size: 'laptop' | 'phone' = 'laptop'): Promise<void> => {
  const nothing = (): void => {};
  const plug = partial<Plug>({
    who: LOADING,
    account: LOADING,
    markets: LOADING,
    candles: () => CANDLES,
    lab: partial<LabPart>({
      waits: LOADING,
      goes: LOADING,
      unfinished: LOADING,
      ideas: LOADING,
      turn: LOADING,
      tests: () => still(known([])),
      test: () => LOADING,
      carry: () => {},
      carried: () => WORDS,
      ...part,
    }),
    alone: partial<AlonePart>({ may: LOADING, now: LOADING, runs: LOADING }),
  });
  return act(async () =>
    root.render(size === 'phone' ? <LabPhone plug={plug} back={nothing} door={nothing} /> : <LabRoom plug={plug} door={nothing} />),
  );
};

// Catches: a test that takes the final check of another idea without its name and what that means before the press, and a yes that forgets what was
// agreed before it.
it('says what another idea loses before the press, and repeats exactly what was asked', async () => {
  const asked: object[] = [];
  const no = (more: Partial<LabNo>): LabNo => ({ ok: false, words: 'No.', ...more });
  const confirm = async (_id: string, { stop: _stop, ...how }: Parameters<LabPart['confirm']>[1] = {}): Promise<LabAnswer<LabStarted>> => {
    asked.push(how);
    if (!how.nothingKept) return no({ seen: true });
    return how.givesUp
      ? { ok: true, value: { test: 't', idea: 'i', repeated: false } }
      : no({ loses: [{ id: 'older', name: 'the older idea', idea: OLDER }], costsNothing: { from: 0, until: Date.UTC(2026, 9, 29) } });
  };
  await room({ confirm, read: async () => ({ ok: true, value: DRAFT }) });
  await press('Read it back to me');
  await press('Yes, test this');
  await press('Test these days without a final check');
  expect(box.querySelector('.lab-keeper')?.textContent).toContain('the older idea');
  expect(box.textContent).toContain('that idea loses its final check for good');
  expect(box.textContent).toContain('29 Oct to 28 Dec 2026');
  // The same yes would only be refused again.
  expect(named('Yes, test this')?.disabled).toBe(true);
  expect(asked).toEqual([{}, { nothingKept: true }]);
  await press('Test it anyway');
  expect(asked.at(-1)).toEqual({ nothingKept: true, givesUp: ['older'] });
});

// Catches: "your rule can't be read" over a rule that was read, and a stop nobody chose.
it('shows what was understood when only the stop is missing, and adds the one they press', async () => {
  const read: string[] = [];
  await room({
    read: async ({ text }) => {
      read.push(text);
      return text === WORDS
        ? {
            ok: false,
            words: 'Something is still missing.',
            understood: ['Buy (go long) when it fell.'],
            asks: [{ line: null, about: null, why: 'say the stop' }],
            offers: [{ words: `${WORDS}. Stop at 5%.`, changed: ['Here it is 5%.'], kind: 'almost' }],
          }
        : { ok: true, value: DRAFT };
    },
  });
  await press('Read it back to me');
  expect(box.textContent).toContain('Your idea is clear. Only its stop is missing.');
  expect(box.textContent).toContain('Buy (go long) when it fell.');
  expect(box.textContent).not.toContain('None is exactly what you wrote');
  await press('10%');
  expect(read).toEqual([WORDS, `${WORDS}. Stop at 10%.`]);
  expect(named('Yes, test this')).toBeDefined();
});

// Catches: an idea tried on another coin that stands in the list under the words of the first coin, told apart by its picture alone.
it('names the coin of every idea in the list, whatever coin its words name', async () => {
  const name = 'Short SOL on the 1 hour chart';
  await room({ ideas: still(known(['SOL', 'BTC'].map((coin) => partial<LabIdea>({ ...OLDER, id: coin, name, coin })))) });
  const said = [...box.querySelectorAll('.lab-ideas .lab-idea .name small')].map((one) => one.textContent);
  expect(said).toEqual([expect.stringContaining('On SOL · 1 try'), expect.stringContaining('On BTC · 1 try')]);
});

// Catches: a yes that goes on after a reload, missing from the list or beside an offer to say yes once more (#20804).
for (const size of ['laptop', 'phone'] as const)
  it(`says in the list that a kept yes is on its way (${size})`, async () => {
    if (size === 'phone') vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const says = async (ideas: Known<readonly LabIdea[]>): Promise<string> => {
      await room({ goes: still(known(true)), unfinished: still(known(null)), carried: () => '', ideas: still(ideas) }, size);
      return box.textContent!;
    };
    expect(await says({ is: 'loading' })).toContain('Your test is on its way.');
    expect(await says(known([]))).toContain('Your test is on its way.');
    const beside = await says(known([OLDER]));
    expect(beside).toContain('One more is on its way.');
    expect(beside).toContain('the older idea');
    expect(beside).not.toContain('Not tested yet');
    vi.unstubAllGlobals();
  });

// Catches: a test that begins with another amount than the one somebody named, or with $1,000 that nobody can change (#20838).
it('says what the test begins with, and how to change it where nobody named it', async () => {
  let draft: LabDraft = { ...DRAFT, money: '10000.5', isMoneyNamed: true };
  await room({ read: async () => ({ ok: true, value: draft }) });
  await press('Read it back to me');
  expect(box.querySelector('.lab-facts')?.textContent).toContain('Money it begins with$10,000.50');
  expect(box.textContent).not.toContain('You named no money');
  await act(async () => root.unmount());
  root = createRoot(box);
  draft = DRAFT;
  await room({ read: async () => ({ ok: true, value: draft }) });
  await press('Read it back to me');
  expect(box.querySelector('.lab-facts')?.textContent).toContain('Money it begins with$1,000');
  expect(box.textContent).toContain('add “start with” and the amount to your words');
});
