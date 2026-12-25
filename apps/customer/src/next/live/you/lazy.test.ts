import { afterEach, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { LOADING, type Store } from '../store';
import { createPerson } from './index';
import type { MakeOwn } from './reads';

vi.mock('../wallet', () => ({
  picking: { read: () => ({ is: 'known', value: false, at: 0 }), watch: () => () => undefined },
  pick: vi.fn(),
}));
vi.mock('../services', () => ({ walletNow: { read: () => ({ wallets: [], status: 'disconnected' }), watch: () => () => undefined } }));

const store = <T>(read: () => T): Store<T> => ({ read, watch: () => () => undefined });
function open() {
  let user = 'one';
  const names: string[] = [];
  const values: Record<string, unknown> = {
    freeze: { frozen: true, reason: 'personal' },
    broken: { case: null },
    closing: { closure: null },
    letters: [{ id: 'ticket', customerStatus: 'awaiting_reply' }],
    handle: { handle: 'chosen', changesLeft: 1, discoverable: false },
    'letter-ticket': [],
  };
  const own: MakeOwn = <T>(name: string) => {
    names.push(name);
    const value = name in values ? { value: values[name] as T, at: 1 } : LOADING;
    return { now: store(() => value), again: vi.fn() };
  };
  const call = vi.fn(async () => Response.json({ result: { data: { cancelled: true } } }));
  const api = createApiClient({ fetch: call });
  const person = createPerson({
    api: () => api,
    userId: store(() => user),
    own,
    changed: vi.fn(),
    said: store(() => LOADING),
    readAgain: vi.fn(),
    settle: async () => undefined,
    trading: { now: store(() => ({ is: 'loading' })), up: store(() => ({ is: 'loading' })), end: async () => null },
  });
  return {
    person,
    names,
    call,
    switchUser: () => {
      user = 'two';
    },
  };
}

afterEach(() => {
  vi.doUnmock('./full');
});

// Catches a cold open fetching all account actions just to hide amounts, identify the Desk wallet, or show the two badges.
it('keeps settings, standing, wallet selection and unread letters live before loading the account', async () => {
  const load = vi.fn();
  vi.doMock('./full', async (original) => {
    load();
    return original();
  });
  const { person: p, names } = open();
  const off = [p.settings!, p.standing, p.picking!, p.wallets!, p.letters.list].map((one) => one.watch(vi.fn()));
  expect(p.standing.read()).toMatchObject({ is: 'known', value: { is: 'frozen' } });
  expect(p.letters.list.read()).toMatchObject({ is: 'known', value: [{ is: 'answered' }] });
  expect(p.settings!.read()).toMatchObject({ value: { hideAmounts: false } });
  const change = p.do({ do: 'set', settings: { hideAmounts: true } });
  expect(p.settings!.read()).toMatchObject({ value: { hideAmounts: true } });
  expect(await change).toMatchObject({ result: 'done' });
  await p.do({ do: 'set', settings: { hideAmounts: false } });
  expect(p.can('set')).toBe(true);
  expect(p.can('close account')).toBe(false);
  expect(p.before({ do: 'freeze', why: 'a break' }).refused).toBeTruthy();
  expect(p.me.read()).toBe(p.me.read());
  expect(p.security.read().is).toBe('loading');
  expect(p.letters.lines('ticket').read().is).toBe('loading');
  await vi.dynamicImportSettled();
  expect(load).not.toHaveBeenCalled();
  expect(names).toEqual(['freeze', 'broken', 'closing', 'letters']);
  for (const stop of off) stop();
});

it('connects concurrent watchers once and leaves an abandoned read alone', async () => {
  const { person: p, names } = open();
  const me = vi.fn(),
    safe = vi.fn(),
    gone = vi.fn();
  const off = p.me.watch(me),
    stop = p.security.watch(safe);
  p.devices.watch(gone)();
  await vi.dynamicImportSettled();
  expect(me).toHaveBeenCalledOnce();
  expect(safe).toHaveBeenCalledOnce();
  expect(gone).not.toHaveBeenCalled();
  expect(p.me.read()).toMatchObject({ is: 'known', value: { handle: 'chosen' } });
  expect(p.can('close account')).toBe(true);
  expect(p.before({ do: 'freeze', why: 'a break' }).takes.length).toBeGreaterThan(0);
  expect(names.filter((name) => name === 'factors')).toHaveLength(1);
  expect(names.filter((name) => name === 'freeze')).toHaveLength(1);
  expect(names.filter((name) => name === 'letters')).toHaveLength(1);
  off();
  stop();
});

it('restores active reads on retry after a failed import, without replaying a failed action', async () => {
  vi.doMock('./full', () => {
    throw new Error('Unavailable');
  });
  const { person: p, call } = open();
  const heard = vi.fn();
  const off = p.me.watch(heard);
  expect(await p.do({ do: 'stop the reset' })).toMatchObject({ result: 'refused' });
  expect(p.me.read().is).toBe('unknown');
  expect(heard).toHaveBeenCalledOnce();
  expect(call).not.toHaveBeenCalled();
  vi.doUnmock('./full');
  expect(await p.do({ do: 'stop the reset' })).toMatchObject({ result: 'done' });
  expect(call).toHaveBeenCalledOnce();
  expect(heard).toHaveBeenCalledTimes(2);
  expect(p.me.read().is).toBe('known');
  off();
});

it('loads for an action alone and never sends it for a different person', async () => {
  const { person: p, call, switchUser } = open();
  const result = p.do({ do: 'stop the reset' });
  switchUser();
  expect(await result).toMatchObject({ result: 'refused', code: 'next.changed' });
  expect(call).not.toHaveBeenCalled();
  expect(p.can('close account')).toBe(true);
});
