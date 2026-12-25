// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Answer, PersonHere, Security } from '../../plug/person.ts';
import type { Plug } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { AccountForm } from './form.tsx';
import { AccountRoom } from './room.tsx';
import { AccountSheet } from './sheet.tsx';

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

// Catches: the removal heading lost the selected passkey (#18083). An order can target the right ID while the heading names nothing.
it.each(['desktop', 'phone'])('names the selected passkey before confirming removal on %s', async (screen) => {
  const remove = { do: 'remove way in', id: 'second' } as const,
    security = partial<Security>({
      ways: [
        { id: 'first', kind: 'passkey', words: 'Home laptop', added: null, for: ['sign in'] },
        { id: 'second', kind: 'passkey', words: 'Travel phone', added: null, for: ['sign in'] },
      ],
      idle: { seconds: null, range: { from: 60, to: 3600 } },
    }),
    ask = vi.fn<PersonHere['do']>(async (): Promise<Answer> => ({
      result: 'asks',
      ask: { id: 'proof', words: 'Confirm removal', good: ['passkey'], until: 0 },
    })),
    person = partial<PersonHere>({
      security: still({ is: 'known', value: security, at: 0 }),
      can: () => false,
      before: () => ({ refused: null, takes: [] }),
      do: ask,
      over: () => undefined,
    }),
    house = partial<House>({ plug: partial<Plug>({ person }) });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        {screen === 'desktop' ? (
          <AccountRoom trail={[{ k: 'account', act: remove }]} back={() => undefined} shut={() => undefined} />
        ) : (
          <AccountSheet act={remove} at={0} />
        )}
      </HouseIs.Provider>,
    ),
  );
  expect(ask).toHaveBeenCalledWith(remove);
  expect(document.querySelector('.y-act h2, .y-head')?.textContent).toBe('Take away Travel phone');
  if (screen === 'desktop') expect(document.querySelector('.y-hand')?.getAttribute('aria-label')).toBe('Take away Travel phone');
});

// Catches: a change to the account left open for five minutes, which then says "start again" at every press and can't be started again.
it('starts again after the proof stood open for too long', async () => {
  let n = 0;
  const said = (): string => document.body.textContent ?? '',
    press = async (name: string): Promise<void> => {
      const one = [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
      await act(async () => one.click());
    },
    nothing = { read: () => ({ is: 'loading' as const }), watch: () => () => undefined },
    safe = { is: 'known' as const, value: partial<Security>({ ways: [], open: [] }), at: 0 },
    person = partial<NonNullable<Plug['person']>>({
      security: { ...nothing, read: () => safe },
      standing: nothing,
      devices: nothing,
      me: nothing,
      before: () => ({ refused: null, takes: [] }),
      over: () => undefined,
      do: async (): Promise<Answer> => ({
        result: 'asks',
        ask: { id: `${++n}`, words: 'Keep your account', good: ['passkey'], until: 0 },
      }),
      prove: async (ask): Promise<Answer> =>
        ask.id === '1'
          ? { result: 'refused', code: 'next.too_late', words: 'That took too long. Start again.' }
          : { result: 'done', words: 'Your account stays open.' },
    }),
    house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug: partial<Plug>({ person }) });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <AccountForm act={{ do: 'keep account' }} back={() => undefined} go={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  await press('Confirm with my passkey');
  expect(said()).toContain('Start again');
  await press('Try again');
  await press('Confirm with my passkey');
  expect(said()).toContain('Your account stays open.');
});
