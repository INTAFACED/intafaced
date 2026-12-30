// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Plug } from '../../plug.ts';
import type { Run, RunsAnswer, RunsNow, RunsPart } from '../../plug/runs.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { useBegin } from './begin-way.ts';
import { Begin } from './begin.tsx';

const partial = <T,>(one: Partial<T>): T => one as T;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const run: Run = {
  id: '2',
  began: Date.parse('2026-12-24T12:00:00Z'),
  start: '10000',
  added: '0',
  worth: '0',
  made: '-10000',
  coins: [],
  open: 0,
};
// Catches: the add-money link quoting the minimum for starting a new account instead.
it('quotes the minimum for adding funds to this practice account', async () => {
  const now = partial<RunsNow>({ now: run, add: { least: '250', most: '1000000' }, least: '10000' });
  const plug = partial<Plug>({ runs: partial<RunsPart>({ now: still({ is: 'known', value: now, at: 0 }) }) });
  const Link = () => <span>{useBegin()?.name}</span>;
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Link />
      </HouseIs.Provider>,
    ),
  );
  expect(document.body.textContent).toBe('Add $250 or more in practice funds');
});

async function show(over: Partial<RunsNow> = {}, says: Partial<Pick<RunsPart, 'add' | 'begin' | 'back'>> = {}) {
  const done = async (): Promise<RunsAnswer> => ({ result: 'done', words: 'It worked.' });
  const part = { add: vi.fn(done), begin: vi.fn(done), back: vi.fn(done), ...says };
  const now: RunsNow = {
    now: run,
    aside: [],
    add: { least: '100', most: '1000000' },
    least: '10000',
    most: '1000000',
    holds: null,
    ...over,
  };
  const plug = partial<Plug>({ runs: { ...part, now: still({ is: 'known', value: now, at: 0 }) } });
  await act(async () => root.render(<HouseIs.Provider value={partial<House>({ plug })}>{<Begin />}</HouseIs.Provider>));
  const button = (name: string) => [...document.querySelectorAll('button')].find((one) => one.textContent === name);
  const press = (name: string) => act(async () => button(name)!.click());
  const type = async (text: string) => {
    const field = document.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  return { part, button, press, type, off: (name: string) => button(name)!.getAttribute('aria-disabled') === 'true' };
}

// Catches: "This can't be done here" said to somebody whose account is only still being read, or couldn't be.
it('says that it is reading, or why it can’t, and only then that there is no such thing', async () => {
  const says = async (now: ReturnType<RunsPart['now']['read']>) => {
    const plug = partial<Plug>({ runs: partial<RunsPart>({ now: still(now) }) });
    await act(async () => root.render(<HouseIs.Provider value={partial<House>({ plug })}>{<Begin />}</HouseIs.Provider>));
    return document.body.textContent;
  };
  expect(await says({ is: 'loading' })).toBe('Reading your money here…');
  expect(await says({ is: 'unknown', why: 'This can’t be read right now. We keep asking.' })).toBe(
    'This can’t be read right now. We keep asking.',
  );
  expect(await says({ is: 'known', value: null, at: 0 })).toBe('This can’t be done here.');
});

// Catches: no way back for somebody who lost it all, or a page that doesn't say whose money it is.
it('adds dollars or begins again with one amount, and says that it isn’t real money', async () => {
  const { part, press, type } = await show();
  expect(document.body.textContent).toContain('It isn’t real money');
  // with amounts hidden, what they have is covered and what they press is not
  expect(document.querySelector('.y-lead b')!.closest('[data-open]')).toBeNull();
  expect([...document.querySelectorAll('.press')].every((one) => one.closest('[data-open]'))).toBe(true);
  await press('Add $10,000');
  expect(part.add).toHaveBeenCalledWith('10000');
  expect(document.querySelector('[role=status]')!.textContent).toBe('It worked.');
  await type('25k');
  await press('Begin again with $25,000');
  expect(part.begin).toHaveBeenCalledWith('25000');
});

// Catches: a trader in the middle of a session who can't get dollars because something is open.
it('still adds while something is open, and says why a fresh start waits', async () => {
  const { part, press, off } = await show({ holds: 'First close what is open.' });
  expect(document.body.textContent).toContain('First close what is open.');
  expect(off('Begin again with $10,000')).toBe(true);
  await press('Begin again with $10,000');
  expect(part.begin).not.toHaveBeenCalled();
  await press('Add $10,000');
  expect(part.add).toHaveBeenCalledTimes(1);
});

// Catches: an amount that reads as another one, and a press while the last one is on its way.
it('takes whole dollars in its range only, and one press at a time', async () => {
  const wait = vi.fn((): Promise<RunsAnswer> => new Promise(() => undefined));
  const { press, type, off } = await show({}, { add: wait });
  for (const wrong of ['99', '1000001', '100.5', '-500', 'abc']) {
    await type(wrong);
    expect([wrong, off('Add'), off('Begin again')]).toEqual([wrong, true, true]);
    expect(document.querySelector('[role=alert]')!.textContent).toBe('Whole dollars, from $100 to $1,000,000.');
  }
  await type('500');
  expect(off('Begin again')).toBe(true);
  expect(document.body.textContent).toContain('A fresh start begins with $10,000 at least.');
  await press('Add $500');
  await press('Adding…');
  expect(wait).toHaveBeenCalledTimes(1);
});

// Catches: an account from before that can't be told from another, or that can't be brought back.
it('lists the accounts from before and brings one back', async () => {
  const before = { ...run, id: '1', added: '5000', worth: '12.5', made: '-14987.5', coins: [{ coin: 'SOL', size: '2' }], since: run.began };
  const { part, press } = await show({ aside: [before] });
  const text = document.querySelector('.y-told')!.textContent;
  expect(text).toContain('$12.50 + 2 SOL');
  expect(text).toMatch(/Began with \$10,000(?:\.00)? on .*, got \$5,000(?:\.00)? more, lost \$14,987\.50/);
  await press('Bring back');
  expect(part.back).toHaveBeenCalledWith('1');
});
