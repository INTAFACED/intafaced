// @vitest-environment happy-dom
/** Account forms opened while the actions file is still on the way: sign out works at once, and auto-sending forms wait and send once it arrives. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../shared/api';
import type { Known, Plug } from '../../plug';
import { cell } from '../../live/cell';
import { later } from '../../live/later';
import type { Acts } from '../../live/you/acts';
import type { Whole } from '../../live/you/index';
import { personLater } from '../../live/you/later';
import { HouseIs, type House } from '../columns/kit.tsx';
import { AccountForm } from './form.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(one: unknown): T => one as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });

function deferred<T>() {
  let go!: (v: T) => void;
  let fail!: (e: Error) => void;
  const load = vi.fn(
    () =>
      new Promise<T>((resolve, reject) => {
        go = resolve;
        fail = reject;
      }),
  );
  return { load, part: later(load), go: (v: T) => go(v), fail: () => fail(new Error('offline')) };
}

function makeForm(actAsked: Parameters<typeof AccountForm>[0]['act']) {
  const person = deferred<Whole>();
  const acts = deferred<Acts>();
  const security = cell(
    known({
      ways: [],
      recoveryCodesLeft: null,
      mailWord: null,
      asksForPasskey: false,
      knowsDevices: false,
      lock: { on: false, until: null },
      idle: { seconds: 1800, range: { from: 300, to: 3600 } },
      reset: null,
      open: [],
    }),
  );
  const standing = cell(known({ is: 'open' as const }));
  const you = personLater(person.part, acts.part, {
    api: () => partial<ApiClient>({}),
    userId: { read: () => 'u1', watch: () => () => undefined },
    own: partial(() => ({ now: cell(), again: () => undefined })),
    settings: { now: cell(known({ hideAmounts: false })), set: () => ({ result: 'done', words: 'Saved.' }) },
  });
  const plug = partial<Plug>({
    person: {
      ...you,
      standing: standing as never,
      security: security as never,
      devices: cell(known({ list: [], waiting: [] })) as never,
      me: cell(
        known({
          id: 'u1',
          handle: 'u1',
          handleChanges: null,
          findable: false,
          name: null,
          email: null,
          phone: null,
          invitedBy: null,
          since: 1,
        }),
      ) as never,
    },
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const house = partial<House>({ plug, leave: () => undefined });
  act(() => {
    root.render(
      <HouseIs.Provider value={house}>
        <AccountForm act={actAsked} back={() => undefined} go={() => undefined} />
      </HouseIs.Provider>,
    );
  });
  return {
    host,
    root,
    acts,
    cleanup: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

it('renders the sign out button immediately before the actions file arrives', () => {
  const { host, acts, cleanup } = makeForm({ do: 'sign out' });
  try {
    expect(host.querySelector('button')?.textContent).toContain('Sign out');
    expect(host.textContent).not.toContain('still loading');
    expect(acts.load).not.toHaveBeenCalled();
  } finally {
    cleanup();
  }
});

it('waits for the actions file before mounting an auto-sending form, then sends once it arrives', async () => {
  const { host, acts, cleanup } = makeForm({ do: 'someone got in' });
  try {
    const send = vi.fn(async () => ({ result: 'done' as const, words: 'Account frozen.' }));
    expect(host.querySelector('form')).toBeNull();
    expect(acts.load).toHaveBeenCalledTimes(1);
    await act(async () => {
      acts.go(
        partial<Acts>({
          before: () => ({ refused: null, takes: [] }),
          do: send,
          over: () => undefined,
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ do: 'someone got in' });
  } finally {
    cleanup();
  }
});
