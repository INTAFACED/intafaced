// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME_TILES_NAMESPACE, type HomeTilesValue } from '@intafaced/contracts/home-tiles-preferences';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';
import type { ApiResult } from '../../../shared/api';

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

type PendingCall = {
  record: unknown;
  input: unknown;
  reply: Deferred<ApiResult<unknown>>;
};

const sessionState = vi.hoisted(() => ({
  userId: 'user-home-ia-03',
  calls: [] as PendingCall[],
}));

vi.mock('../../session', () => ({
  useSession: () => ({
    userId: sessionState.userId,
    api: {
      call: (record: unknown, input: unknown) => {
        const reply = deferred<ApiResult<unknown>>();
        sessionState.calls.push({ record, input, reply });
        return reply.promise;
      },
    },
  }),
}));

import { CustomiseHome } from './CustomiseHome';
import { useHomeLayout, type HomeLayout } from './tiles-data';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root | null = null;
let latestHome: HomeLayout | null = null;

function Harness() {
  const home = useHomeLayout();
  latestHome = home;
  return <CustomiseHome home={home} mode="pro" />;
}

async function mount() {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<Harness />));
}

async function openDialog() {
  const trigger = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Customise Home'));
  expect(trigger).toBeTruthy();
  await act(async () => trigger!.click());
  const dialog = document.querySelector('[role="dialog"], dialog');
  expect(dialog).toBeTruthy();
  return dialog!;
}

const getCheckbox = (dialog: Element, label: string) =>
  dialog.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="${label}"]`)!;

const getButton = (dialog: Element, label: string) => dialog.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

const okPref = (version: number, value: HomeTilesValue | null): ApiResult<unknown> => ({
  ok: true,
  data: { namespace: HOME_TILES_NAMESPACE, version, value },
});

const okStored = (version: number, value: HomeTilesValue): ApiResult<unknown> => ({
  ok: true,
  data: { namespace: HOME_TILES_NAMESPACE, version, value, outcome: 'stored' as const },
});

const down: ApiResult<unknown> = { ok: false, reason: 'unreachable', message: 'down' };

beforeEach(() => {
  localStorage.clear();
  sessionState.userId = 'user-home-ia-03';
  sessionState.calls = [];
  latestHome = null;
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('CustomiseHome and useHomeLayout (J-home-ia-03 #1)', () => {
  it('waits for the initial account layout read before enabling edits, then flips the checkbox on click before the write answers', async () => {
    await mount();
    expect(sessionState.calls).toHaveLength(1);
    expect(sessionState.calls[0]!.record).toBe(IDENTITY_PREFERENCES_GET);

    const dialog = await openDialog();
    const list = dialog.querySelector('ul.lt-rows')!;
    const markets = getCheckbox(dialog, 'Show Markets');
    const reset = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Reset')!;

    // While the initial account read is in flight, controls stay disabled so no click races the load.
    expect(list.getAttribute('aria-busy')).toBe('true');
    expect(markets.disabled).toBe(true);
    expect(reset.disabled).toBe(true);

    // Once the initial read settles, controls enable.
    await act(async () => {
      sessionState.calls[0]!.reply.resolve(okPref(0, null));
    });
    expect(list.getAttribute('aria-busy')).toBeNull();
    expect(markets.disabled).toBe(false);
    expect(reset.disabled).toBe(false);

    // Clicking the checkbox updates its checked state immediately, before preferences.set answers.
    await act(async () => {
      markets.click();
    });
    expect(markets.checked).toBe(false);
    expect(sessionState.calls).toHaveLength(2);
    expect(sessionState.calls[1]!.record).toBe(IDENTITY_PREFERENCES_SET);

    await act(async () => {
      sessionState.calls[1]!.reply.resolve(okStored(1, { order: [], hidden: ['markets'] }));
    });
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe('Saved to your account.');
  });

  it('clears the previous saved status while a subsequent move is still in flight', async () => {
    await mount();
    await act(async () => {
      sessionState.calls[0]!.reply.resolve(okPref(0, null));
    });

    const dialog = await openDialog();
    await act(async () => {
      getCheckbox(dialog, 'Show Markets').click();
    });
    await act(async () => {
      sessionState.calls[1]!.reply.resolve(okStored(1, { order: [], hidden: ['markets'] }));
    });
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe('Saved to your account.');

    // Start moving Recent activity up: status must clear until this write itself settles.
    await act(async () => {
      getButton(dialog, 'Move Recent activity up').click();
    });
    expect(dialog.querySelector('[role="status"]')).toBeNull();
    expect(sessionState.calls).toHaveLength(3);
    expect(sessionState.calls[2]!.record).toBe(IDENTITY_PREFERENCES_SET);

    const written = (sessionState.calls[2]!.input as { value: HomeTilesValue }).value;
    await act(async () => {
      sessionState.calls[2]!.reply.resolve(okStored(2, written));
    });
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe('Saved to your account.');
  });

  it('unlocks controls after a failed initial read and flips the checkbox on click even while rereading the version', async () => {
    await mount();
    const dialog = await openDialog();
    const markets = getCheckbox(dialog, 'Show Markets');
    expect(markets.disabled).toBe(true);

    // Initial read fails: controls unlock so the person can retry by acting.
    await act(async () => {
      sessionState.calls[0]!.reply.resolve(down);
    });
    expect(markets.disabled).toBe(false);

    // Clicking flips the checkbox immediately even though save() must reread the version first.
    await act(async () => {
      markets.click();
    });
    expect(markets.checked).toBe(false);
    expect(sessionState.calls).toHaveLength(2);
    expect(sessionState.calls[1]!.record).toBe(IDENTITY_PREFERENCES_GET);

    await act(async () => {
      sessionState.calls[1]!.reply.resolve(okPref(0, null));
    });
    expect(markets.checked).toBe(false);
    expect(sessionState.calls).toHaveLength(3);
    expect(sessionState.calls[2]!.record).toBe(IDENTITY_PREFERENCES_SET);

    await act(async () => {
      sessionState.calls[2]!.reply.resolve(okStored(1, { order: [], hidden: ['markets'] }));
    });
    expect(markets.checked).toBe(false);
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe('Saved to your account.');
  });

  it('ignores a slow initial read that resolves after a save has already updated the layout and version', async () => {
    await mount();
    expect(sessionState.calls).toHaveLength(1);
    const initialGet = sessionState.calls[0]!;

    // Trigger a save while the initial useResource read is still pending.
    let outcomePromise!: Promise<string>;
    await act(async () => {
      outcomePromise = latestHome!.save({ order: [], hidden: ['markets'] });
    });
    expect(latestHome!.layout).toEqual({ order: [], hidden: ['markets'] });
    expect(sessionState.calls).toHaveLength(2);
    expect(sessionState.calls[1]!.record).toBe(IDENTITY_PREFERENCES_GET);

    await act(async () => {
      sessionState.calls[1]!.reply.resolve(okPref(0, null));
    });
    expect(sessionState.calls).toHaveLength(3);
    expect(sessionState.calls[2]!.record).toBe(IDENTITY_PREFERENCES_SET);

    await act(async () => {
      sessionState.calls[2]!.reply.resolve(okStored(1, { order: [], hidden: ['markets'] }));
    });
    expect(await outcomePromise).toBe('saved');

    // Now the stale initial read arrives with version 0 / value null: it must not overwrite version 1.
    await act(async () => {
      initialGet.reply.resolve(okPref(0, null));
    });
    expect(latestHome!.layout).toEqual({ order: [], hidden: ['markets'] });

    // A follow-up save must send ifVersion: 1, not 0.
    await act(async () => {
      void latestHome!.save({ order: [], hidden: [] });
    });
    const nextSet = sessionState.calls[3]!;
    expect(nextSet.record).toBe(IDENTITY_PREFERENCES_SET);
    expect((nextSet.input as { ifVersion: number }).ifVersion).toBe(1);
  });
});
