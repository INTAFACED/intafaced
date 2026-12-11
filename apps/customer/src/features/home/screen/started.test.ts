import { describe, expect, it, vi } from 'vitest';
import { betaDropsLink } from '../../../app/beta-links';
import betaScreens from '../../../app/beta-screens.json';
import { betaRoomList } from '../../../app/beta-volt';
import { rooms } from '../../../app/navigation';
import { buildSteps, dismissKey, lastOpenKey, progress, readLastOpen, tradeStatus, writeLastOpen, type StepId, type StepStatus } from './started';

describe('Get started: each step reads real answers', () => {


  const account = (...totals: string[]) => ({ balances: totals.map((total) => ({ total })) });




  const noAccount = { state: 'read', accounts: [] } as const;
  it('first trade: one trade line anywhere in the history is done; none is not yet; unread is never done', () => {
    expect(tradeStatus('found', noAccount)).toBe('done');
    expect(tradeStatus('none', noAccount)).toBe('todo');
    expect(tradeStatus('loading', noAccount)).toBe('checking');
    expect(tradeStatus('failed', noAccount)).toBe('unknown');
  });

  it('first trade: a fill the venue reports on a trading account is done, though the history holds no trade line', () => {
    expect(tradeStatus('none', { state: 'read', accounts: [false, true] })).toBe('done');
    expect(tradeStatus('failed', { state: 'read', accounts: [true] })).toBe('done');
    expect(tradeStatus('loading', { state: 'read', accounts: [null, true] })).toBe('done');
    expect(tradeStatus('found', { state: 'unread' })).toBe('done');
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

