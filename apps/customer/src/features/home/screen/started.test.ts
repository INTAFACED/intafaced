import { describe, expect, it, vi } from 'vitest';
import { betaDropsLink } from '../../../app/beta-links';
import betaScreens from '../../../app/beta-screens.json';
import { betaRoomList } from '../../../app/beta-volt';
import { rooms } from '../../../app/navigation';
import { homeCopy } from './copy';
import {
  alertStatus,
  buildSteps,
  depositStatus,
  dismissKey,
  lastOpenKey,
  progress,
  readDismissed,
  readLastOpen,
  securityStatus,
  tradeStatus,
  verificationStatus,
  writeDismissed,
  writeLastOpen,
  type StepId,
  type StepStatus,
} from './started';

describe('Get started: each step reads real answers', () => {
  it('verification: a held level is done, a pending record is in review, nothing is to do', () => {
    expect(verificationStatus({ tier: 'basic', records: [] })).toBe('done');
    expect(verificationStatus({ tier: 'none', records: [{ status: 'pending' }] })).toBe('review');
    expect(verificationStatus({ tier: 'none', records: [{ status: 'rejected' }] })).toBe('todo');
    expect(verificationStatus({ tier: 'none', records: [] })).toBe('todo');
  });

  it('security: one passkey is done', () => {
    expect(securityStatus(0)).toBe('todo');
    expect(securityStatus(1)).toBe('done');
  });

  it('price alert: a waiting or fired price alert counts, a cancelled one does not', () => {
    expect(alertStatus([])).toBe('todo');
    expect(alertStatus([{ kind: 'price', status: 'cancelled' }])).toBe('todo');
    expect(alertStatus([{ kind: 'funding', status: 'active' }])).toBe('todo');
    expect(alertStatus([{ kind: 'price', status: 'active' }])).toBe('done');
    expect(alertStatus([{ kind: 'price', status: 'fired' }])).toBe('done');
  });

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
    verify: status,
    secure: status,
    deposit: status,
    trade: status,
    alert: status,
  });

  it('has the six steps in order, each leading to a live screen', () => {
    const steps = buildSteps(all('todo'));
    expect(steps.map((step) => step.id)).toEqual(['register', 'verify', 'secure', 'deposit', 'trade', 'alert']);
    expect(steps.map((step) => step.href)).toEqual([
      '/uc/account',
      '/verification',
      '/uc/safe',
      '/uc/recharge',
      '/trade/buy',
      '/notifications?view=alerts',
    ]);
    expect(steps.some((step) => step.href.startsWith('/preview'))).toBe(false);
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

  it('counts all six steps, and is complete only when every one is done', () => {
    expect(progress(buildSteps(all('done')))).toEqual({ done: 6, total: 6, complete: true, settled: true });
    expect(progress(buildSteps({ ...all('done'), alert: 'todo' }))).toMatchObject({ done: 5, total: 6, complete: false });
    expect(progress(buildSteps(all('todo')))).toMatchObject({ done: 0, total: 6, complete: false });
  });

  it('is not settled while an answer is on its way, and an unreadable answer is never counted as done', () => {
    expect(progress(buildSteps({ ...all('done'), trade: 'checking' }))).toMatchObject({
      done: 5,
      settled: false,
      complete: false,
    });
    expect(progress(buildSteps({ ...all('done'), trade: 'unknown' }))).toMatchObject({
      done: 5,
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

describe('Get started: whether the list was open last time (a first-paint hint)', () => {
  const store = () => {
    const map = new Map<string, string>();
    return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) };
  };

  it('is open until a visit has read every step, then follows that visit, per person', () => {
    const storage = store();
    expect(readLastOpen('u1', storage)).toBe(true);
    writeLastOpen('u1', false, storage);
    expect(readLastOpen('u1', storage)).toBe(false);
    expect(readLastOpen('u2', storage)).toBe(true);
    writeLastOpen('u1', true, storage);
    expect(readLastOpen('u1', storage)).toBe(true);
    expect(lastOpenKey('u1')).not.toBe(dismissKey('u1'));
  });

  it('survives storage that throws or is missing: the list is drawn while checking', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readLastOpen('u1', broken)).toBe(true);
    expect(() => writeLastOpen('u1', true, broken)).not.toThrow();
    expect(readLastOpen('u1', null)).toBe(true);
    expect(readLastOpen(null, store())).toBe(true);
  });
});

describe('Home new-user words (plain words)', () => {
  const banned = /unavailable|not connected|restricted|fixture|lifecycle/i;
  const en = homeCopy.forLocale('en');
  it('uses no banned word on the new-user copy', () => {
    for (const key of [
      'No crypto yet',
      'Add money',
      'Watchlist hint',
      'No coins yet',
      'Get started',
      'Step register',
      'Step register hint',
      'Step verify',
      'Step verify hint',
      'Step secure',
      'Step secure hint',
      'Step deposit',
      'Step deposit hint',
      'Step trade',
      'Step trade hint',
      'Step alert',
      'Step alert hint',
      'No activity yet',
      'No activity body',
      'Learn basics body',
      'Learn safety body',
      'Learn charts body',
    ] as const)
      expect(en.t(key), key).not.toMatch(banned);
  });
  it('shows the count as plain words', () => {
    expect(en.t('Steps done', { done: 2, total: 4 })).toBe('2 of 4 done');
  });
});

describe('Home copy in Spanish and French', () => {
  it('covers every new-account line and keeps the count placeholders', () => {
    const newKeys = [
      'Add money',
      'Get started',
      'Steps done',
      'Recent activity',
      'No activity body',
      'Learn',
      'Step deposit hint',
    ] as const;
    for (const locale of ['es', 'fr'] as const) {
      const copy = homeCopy.forLocale(locale);
      for (const key of newKeys) expect(copy.languageFor(key), `${locale} ${key}`).toBe(locale);
      expect(copy.t('Steps done', { done: 2, total: 5 })).toMatch(/2.*5/);
      expect(homeCopy.coverage(locale).missing, locale).toEqual([]);
    }
  });
});
