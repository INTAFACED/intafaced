import { describe, expect, it, vi } from 'vitest';
import { betaDropsLink } from '../../../app/beta-links';
import betaScreens from '../../../app/beta-screens.json';
import { betaRoomList } from '../../../app/beta-volt';
import { rooms } from '../../../app/navigation';
import {
  buildSteps,
  depositStatus,
  dismissKey,
  progress,
  readDismissed,
  tradeStatus,
  writeDismissed,
  type StepId,
  type StepStatus,
} from './started';

describe('Get started: each step reads real answers', () => {
  // Row d115 (17 Nov 2026): the funding step follows the venue's report of the person's trading account, never our ledger.
  const account = (...totals: string[]) => ({ balances: totals.map((total) => ({ total })) });

  it('add money: a balance the venue reports in a trading account is done, in any asset and beside empty ones', () => {
    expect(depositStatus({ state: 'read', accounts: [account('25')] })).toBe('done');
    expect(depositStatus({ state: 'read', accounts: [account('0', '0.000000000000000001')] })).toBe('done');
    expect(depositStatus({ state: 'read', accounts: [account(), account('0'), account('100.5')] })).toBe('done');
  });

  it('add money: no connected wallet, or every trading account read and empty, is to do', () => {
    expect(depositStatus({ state: 'read', accounts: [] })).toBe('todo');
    expect(depositStatus({ state: 'read', accounts: [account()] })).toBe('todo');
    expect(depositStatus({ state: 'read', accounts: [account('0', '0.00'), account('0')] })).toBe('todo');
    // A figure below zero or one that is no decimal is no deposit.
    expect(depositStatus({ state: 'read', accounts: [account('-5', '', 'NaN', '1e3')] })).toBe('todo');
  });

  it('add money: a venue that gave no answer is unknown, never done and never to do; waiting is "checking"', () => {
    expect(depositStatus({ state: 'loading' })).toBe('checking');
    // The connected wallets could not be read: no trading account is known.
    expect(depositStatus({ state: 'unread' })).toBe('unknown');
    // The venue gave no answer for the one account, or for one of two where the other is empty.
    expect(depositStatus({ state: 'read', accounts: [null] })).toBe('unknown');
    expect(depositStatus({ state: 'read', accounts: [account('0'), null] })).toBe('unknown');
    // A deposit the venue did report still counts when another account went unanswered.
    expect(depositStatus({ state: 'read', accounts: [null, account('25')] })).toBe('done');
  });

  const noAccount = { state: 'read', accounts: [] } as const;
  it('first trade: one trade line anywhere in the history is done; none is not yet; unread is never done', () => {
    expect(tradeStatus('found', noAccount)).toBe('done');
    expect(tradeStatus('none', noAccount)).toBe('todo');
    expect(tradeStatus('loading', noAccount)).toBe('checking');
    expect(tradeStatus('failed', noAccount)).toBe('unknown');
  });

  it('first trade: a fill the venue reports on a trading account is done, though the history holds no trade line', () => {
    expect(tradeStatus('none', { state: 'read', accounts: [false, true] })).toBe('done');
    // A fill the venue reports counts even while the history can't be read, or another account went unanswered.
    expect(tradeStatus('failed', { state: 'read', accounts: [true] })).toBe('done');
    expect(tradeStatus('loading', { state: 'read', accounts: [null, true] })).toBe('done');
    expect(tradeStatus('found', { state: 'unread' })).toBe('done');
    // Every account read with no fill, and no trade line, is to do.
    expect(tradeStatus('none', { state: 'read', accounts: [false, false] })).toBe('todo');
  });

  it('first trade: a venue that gave no answer is unknown, never done and never to do; waiting is "checking"', () => {
    expect(tradeStatus('none', { state: 'loading' })).toBe('checking');
    expect(tradeStatus('none', { state: 'unread' })).toBe('unknown');
    expect(tradeStatus('none', { state: 'read', accounts: [false, null] })).toBe('unknown');
  });
});

describe('Get started: the list', () => {
  const all = (status: StepStatus): Record<StepId, StepStatus> => ({
    register: status,
    secure: status,
    deposit: status,
    trade: status,
    alert: status,
  });

  it('leads every step to a room the beta shows', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    try {
      const steps = buildSteps(all('todo'));
      expect(steps.filter((step) => betaDropsLink(step.href))).toEqual([]);
      expect(steps.find((step) => step.id === 'deposit')?.href).toBe('/wallet/venue');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('counts all five steps, and is complete only when every one is done', () => {
    expect(progress(buildSteps(all('done')))).toEqual({ done: 5, total: 5, complete: true, settled: true });
    expect(progress(buildSteps({ ...all('done'), alert: 'todo' }))).toMatchObject({ done: 4, total: 5, complete: false });
    expect(progress(buildSteps(all('todo')))).toMatchObject({ done: 0, total: 5, complete: false });
  });

  it('is not settled while an answer is on its way, and an unreadable answer is never counted as done', () => {
    expect(progress(buildSteps({ ...all('done'), trade: 'checking' }))).toMatchObject({
      done: 4,
      settled: false,
      complete: false,
    });
    expect(progress(buildSteps({ ...all('done'), trade: 'unknown' }))).toMatchObject({
      done: 4,
      settled: true,
      complete: false,
    });
  });
});

describe('Get started: hiding the list is remembered', () => {
  const store = () => {
    const map = new Map<string, string>();
    return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) };
  };

  it('remembers per person', () => {
    const storage = store();
    expect(readDismissed('u1', storage)).toBe(false);
    writeDismissed('u1', storage);
    expect(readDismissed('u1', storage)).toBe(true);
    expect(readDismissed('u2', storage)).toBe(false);
    expect(dismissKey('u1')).not.toBe(dismissKey('u2'));
  });

  it('survives storage that throws or is missing: the list simply shows', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readDismissed('u1', broken)).toBe(false);
    expect(() => writeDismissed('u1', broken)).not.toThrow();
    expect(readDismissed('u1', null)).toBe(false);
    expect(readDismissed(null, store())).toBe(false);
  });
});
