// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

// Each test chooses who is signed in and what the activity read answers. TEST data only.
const world = vi.hoisted(() => ({
  userId: 'u1' as string | null,
  feed: { status: 'loading' } as unknown,
  // The bank's answer to `transfers.held` (PP-send-request-10): by default no held send has this id.
  held: null as unknown,
  // The bank's answers to `transfers.sent`, in turn (J-pay-01 #6): by default the id is not the person's own send.
  sent: [] as unknown[],
  asked: [] as Array<{ procedure: string; input: unknown }>,
  // One client for the whole file, as the session gives one: a new object each render would re-run every read.
  api: {
    query: async (_module: string, procedure: string, input: unknown) => {
      world.asked.push({ procedure, input });
      if (procedure === 'transfers.sent')
        return (
          world.sent.shift() ?? {
            ok: false,
            reason: 'error',
            status: 404,
            code: 'bank.personal_transfer_not_found',
            message: 'Transfer not found',
          }
        );
      return (
        world.held ?? { ok: false, reason: 'error', status: 404, code: 'bank.held_send_not_found', message: 'No held payment with that id' }
      );
    },
    // A call by its record is the same read, named by the record's module and path.
    call: (record: { module: string; path: string }, input: unknown) => world.api.query(record.module, record.path, input),
  },
}));
vi.mock('../../../session/session', () => ({
  useSession: () => ({
    userId: world.userId,
    session: world.userId ? { accessToken: 'x', expiresAt: '2099-01-01T00:00:00Z', userId: world.userId } : null,
    api: world.api,
  }),
}));
vi.mock('../../../../data', async (original) => {
  const real = await original<typeof import('../../../../data')>();
  return {
    ...real,
    createActivityFeed: () => ({ subscribe: () => () => undefined, getSnapshot: () => world.feed }),
  };
});

import { PersonalRoom } from './PersonalRoom';
import { personalRoomFor } from './rooms';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  world.userId = 'u1';
  world.feed = { status: 'loading' };
  world.held = null;
  world.sent = [];
  world.asked = [];
  localStorage.clear();
  history.replaceState(null, '', '/pay');
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
});
async function open(path: string) {
  const match = personalRoomFor(path)!;
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<PersonalRoom match={match} />));
}
const button = (text: string) => [...host.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(text));

describe('personal Pay rooms render', () => {
  it('reads a send the review holds as In review with its reason class, before the activity (J-pay-01 #6)', async () => {
    world.feed = { status: 'ready', data: { items: [], hasMore: false, loadingMore: false, moreFailed: false, loadMore: () => undefined } };
    world.held = {
      ok: true,
      data: {
        transferId: 'held-send-1',
        status: 'in_review',
        reasonClass: 'amount_over_review_line',
        amount: '60',
        assetId: 'USDT',
        note: null,
        reference: null,
        requestId: null,
        toHandle: 'test_friend',
        ledgerTxId: null,
        createdAt: '2026-11-04T10:00:00.000Z',
        decidedAt: null,
      },
    };
    await open('/pay/history/held-send-1');
    expect(world.asked).toEqual([{ procedure: 'transfers.held', input: { transferId: 'held-send-1' } }]);
    const status = host.querySelector('[data-testid="payment-status"]');
    expect(status?.textContent).toBe('In review');
    expect(status?.getAttribute('data-status')).toBe('in_review');
    expect(host.querySelector('[data-testid="payment-review-reason"]')?.textContent).toBe(
      'Large payment check: payments above a set amount are checked before they are sent.',
    );
    expect(host.textContent).toContain('60 USDT');
    expect(host.textContent).toContain('@test_friend');
    expect(host.textContent).not.toContain('This payment is not in your latest activity');
    // A send the review rejected says nothing was sent.
    act(() => root?.unmount());
    root = null;
    world.held = {
      ok: true,
      data: { ...(world.held as { data: object }).data, status: 'rejected', decidedAt: '2026-11-04T11:00:00.000Z' },
    };
    await open('/pay/history/held-send-1');
    expect(host.querySelector('[data-testid="payment-status"]')?.textContent).toBe('Not sent');
    expect(host.querySelector('[data-testid="payment-held-note"]')?.textContent).toBe(
      'The check did not pass, so nothing was sent and nothing left your account.',
    );
  });

  it('reads the sender’s own send as Confirming, and Completed with the partner’s reference once the bank knows (J-pay-01 #6)', async () => {
    world.feed = { status: 'ready', data: { items: [], hasMore: false, loadingMore: false, moreFailed: false, loadMore: () => undefined } };
    const sent = {
      transferId: 'sent-send-1',
      status: 'confirming',
      amount: '2',
      assetId: 'USDT',
      note: 'Coffee, TEST',
      toHandle: 'test_friend',
      partnerMove: null,
      ledgerTxId: null,
      createdAt: '2026-11-04T10:00:00.000Z',
      postedAt: null,
    };
    world.sent = [
      { ok: true, data: sent },
      {
        ok: true,
        data: {
          ...sent,
          status: 'completed',
          partnerMove: { id: 'move-7', label: 'TEST partner bank' },
          postedAt: '2026-11-04T10:01:00.000Z',
        },
      },
    ];
    await open('/pay/history/sent-send-1');
    expect(world.asked).toEqual([
      { procedure: 'transfers.held', input: { transferId: 'sent-send-1' } },
      { procedure: 'transfers.sent', input: { transferId: 'sent-send-1' } },
    ]);
    const status = () => host.querySelector('[data-testid="payment-status"]');
    expect(status()?.textContent).toBe('Confirming');
    expect(status()?.getAttribute('data-status')).toBe('confirming');
    expect(host.querySelector('[data-testid="payment-partner-reference"]')).toBeNull();
    expect(host.textContent).toContain('2 USDT');
    expect(host.textContent).toContain('@test_friend');
    expect(host.textContent).not.toContain('This payment is not in your latest activity');
    await act(async () => button('Check again')!.click());
    expect(status()?.textContent).toBe('Completed');
    expect(status()?.getAttribute('data-status')).toBe('completed');
    expect(host.querySelector('[data-testid="payment-partner-reference"]')?.textContent).toBe('move-7');
    expect(host.textContent).toContain('TEST partner bank reference');
    expect(button('Check again')).toBeUndefined();
  });
});
