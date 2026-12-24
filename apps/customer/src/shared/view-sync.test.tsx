// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from './api';
import { clearPreferenceEdit, currentPreferences, preferenceEditSeq, savePreferences } from './preferences';
import { ACCOUNT_DISPLAY_NAMESPACE } from '@intafaced/contracts/customer-shared-language-sync';
import { AccountViewSync } from '../features/account/ViewSync';
import { TestSessionProvider } from '../features/session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

function resetHideBalances() {
  savePreferences({ hideBalances: false }, { remote: true });
  const seq = preferenceEditSeq('hideBalances');
  if (seq > 0) clearPreferenceEdit('hideBalances', seq);
}

beforeEach(() => {
  vi.useFakeTimers();
  resetHideBalances();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetHideBalances();
  vi.useRealTimers();
});

function makeApi(getReply: (namespace: string) => Promise<ApiResult<unknown>>) {
  const writes: Array<{ namespace: string; value: unknown; ifVersion: number }> = [];
  const api = {
    call: async (record: { module: string; path: string }, input?: unknown): Promise<ApiResult<unknown>> => {
      if (record.module === 'identity' && record.path === 'preferences.get') {
        const ns = (input as { namespace: string }).namespace;
        return getReply(ns);
      }
      if (record.module === 'identity' && record.path === 'preferences.set') {
        const body = input as { namespace: string; value: unknown; ifVersion: number };
        writes.push(body);
        return {
          ok: true,
          data: { namespace: body.namespace, version: body.ifVersion + 1, value: body.value, outcome: 'stored' },
        };
      }
      return { ok: false, reason: 'not_supported', message: 'unexpected call' };
    },
    rest: async () => ({ ok: false as const, reason: 'not_supported' as const, message: 'unused' }),
    canWrite: () => true,
  };
  return { api, writes };
}

describe('AccountViewSync early user preference changes (J-portfolio-02 #6)', () => {
  // Catches: clicking "Hide balances" while initial preferences.get is in flight getting overwritten by the account's
  // older hideBalances=false value and never sending preferences.set.
  it('preserves and sends a setting changed while the initial account read is still in flight', async () => {
    let resolveViewGet!: (res: ApiResult<unknown>) => void;
    const { api, writes } = makeApi((ns) => {
      if (ns === 'ui.view') {
        return new Promise((resolve) => {
          resolveViewGet = resolve;
        });
      }
      return Promise.resolve({ ok: true, data: { namespace: ns, version: 1, value: { locale: 'en', displayCurrency: null } } });
    });

    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-early-1' }, api }}>
          <AccountViewSync />
        </TestSessionProvider>,
      );
    });

    // User presses "Hide balances" before preferences.get returns.
    await act(async () => {
      savePreferences({ hideBalances: true });
    });
    expect(currentPreferences().hideBalances).toBe(true);

    // Server returns the account's prior hideBalances: false.
    await act(async () => {
      resolveViewGet({ ok: true, data: { namespace: 'ui.view', version: 3, value: { hideBalances: false } } });
      await Promise.resolve();
    });

    // The user's click is not reverted by the stale pull, and preferences.set goes out after settle.
    expect(currentPreferences().hideBalances).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(writes).toMatchObject([{ namespace: 'ui.view', value: { hideBalances: true }, ifVersion: 3 }]);
  });

  // Catches: clicking "Hide balances" before AccountViewSync even starts preferences.get (e.g. on first paint)
  // being treated as already agreed with the account and never sending preferences.set.
  it('sends a setting changed before the initial account read starts, even when the account holds no value yet', async () => {
    const { api, writes } = makeApi((ns) =>
      Promise.resolve({ ok: true, data: { namespace: ns, version: 0, value: ns === 'ui.view' ? {} : null } }),
    );

    // User clicks "Hide balances" before AccountViewSync mounts / pulls.
    savePreferences({ hideBalances: true });

    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-early-2' }, api }}>
          <AccountViewSync />
        </TestSessionProvider>,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    expect(currentPreferences().hideBalances).toBe(true);
    expect(writes).toMatchObject([{ namespace: 'ui.view', value: { hideBalances: true }, ifVersion: 0 }]);
  });

  // Catches: normal boot without any user click failing to adopt the account's saved setting or sending a spurious write.
  it('adopts the account setting with no write when the user did not change it', async () => {
    const { api, writes } = makeApi((ns) =>
      Promise.resolve({
        ok: true,
        data: { namespace: ns, version: 2, value: ns === 'ui.view' ? { hideBalances: true } : { locale: 'en', displayCurrency: null } },
      }),
    );

    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-early-3' }, api }}>
          <AccountViewSync />
        </TestSessionProvider>,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    expect(currentPreferences().hideBalances).toBe(true);
    expect(writes).toEqual([]);
  });

  // Catches: User A editing a preference and signing out before push finishes must not overwrite User B's remote setting.
  it('clears pending edit markers on sign-out so User A edits never overwrite User B remote preferences', async () => {
    const a = makeApi((ns) =>
      Promise.resolve({ ok: true, data: { namespace: ns, version: 1, value: ns === 'ui.view' ? { hideBalances: false } : null } }),
    );
    const b = makeApi((ns) =>
      Promise.resolve({ ok: true, data: { namespace: ns, version: 4, value: ns === 'ui.view' ? { hideBalances: false } : null } }),
    );

    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'user-a' }, api: a.api }}>
          <AccountViewSync />
        </TestSessionProvider>,
      );
    });
    // User A toggles hideBalances and signs out before the 500ms settle push runs.
    act(() => savePreferences({ hideBalances: true }));
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, api: a.api }}>
          <AccountViewSync />
        </TestSessionProvider>,
      );
    });
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'user-b' }, api: b.api }}>
          <AccountViewSync />
        </TestSessionProvider>,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    expect(currentPreferences().hideBalances).toBe(false);
    expect(b.writes).toEqual([]);
  });

  // Catches: a visitor choosing a language on the sign-in screen before signing in must survive initial account pull and save.
  it('preserves a visitor language choice made while signed out across sign-in', async () => {
    const { api, writes } = makeApi((ns) =>
      Promise.resolve({
        ok: true,
        data: { namespace: ns, version: 2, value: ns === ACCOUNT_DISPLAY_NAMESPACE ? { locale: 'en', displayCurrency: null } : {} },
      }),
    );

    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, api }}>
          <AccountViewSync />
        </TestSessionProvider>,
      );
    });
    act(() => savePreferences({ language: 'es' }));
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-visitor-1' }, api }}>
          <AccountViewSync />
        </TestSessionProvider>,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    expect(currentPreferences().language).toBe('es');
    expect(writes).toMatchObject([{ namespace: ACCOUNT_DISPLAY_NAMESPACE, value: { locale: 'es', displayCurrency: null }, ifVersion: 2 }]);
  });
});
