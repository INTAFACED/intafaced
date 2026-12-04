// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** svc-support's answers by procedure, and how often each was called. */
let answers: Record<string, unknown>;
const calls: Record<string, number> = {};

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../../session/session', () => {
  const answer = async (_service: string, procedure: string) => {
    calls[procedure] = (calls[procedure] ?? 0) + 1;
    return answers[procedure] ?? { ok: false, reason: 'unreachable', message: 'TEST: not answered here' };
  };
  const api = {
    query: answer,
    mutate: answer,
    call(
      this: { query: (...args: never[]) => unknown; mutate: (...args: never[]) => unknown },
      record: { kind: string; module: string; path: string; output: unknown },
      input?: unknown,
      opts?: unknown,
    ) {
      return Reflect.apply(record.kind === 'query' ? this.query : this.mutate, this, [
        record.module,
        record.path,
        input,
        record.output,
        opts,
      ]);
    },
  };
  return { useApi: () => api, useSession: () => ({ api, userId: null }) };
});

const { GuestRequestRoom } = await import('./GuestRequestRoom');

const THREAD = {
  ticket: {
    id: '22222222-2222-4222-8222-222222222222',
    userId: null,
    category: 'other',
    subject: 'TEST guest request',
    body: 'TEST body',
    status: 'open',
    assigneeId: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
  comments: [],
};

async function open(): Promise<{ host: HTMLElement; unmount: () => Promise<void> }> {
  history.replaceState(null, '', '/support/guest/request#access=TEST-access');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<GuestRequestRoom />));
  await vi.waitFor(() =>
    expect(host.querySelector('[data-testid="support-guest-refusal"], [data-testid="support-guest-ticket"]')).not.toBeNull(),
  );
  return { host, unmount: async () => act(async () => root.unmount()) };
}

describe('a guest link whose read fails (#13184)', () => {
  it('says the request could not be loaded, shows no transport code, and Try again reads it again and shows it', async () => {
    sessionStorage.clear();
    answers = { guestThread: { ok: false, reason: 'uncertain', code: 'INTERNAL_SERVER_ERROR', message: 'TEST boom' } };
    const { host, unmount } = await open();
    const alert = host.querySelector('[data-testid="support-guest-refusal"]');
    expect(alert?.textContent).toContain('Couldn’t load your request.');
    expect(host.textContent).not.toContain('send your request');
    expect(host.textContent).not.toContain('INTERNAL_SERVER_ERROR');
    const retry = host.querySelector<HTMLButtonElement>('[data-testid="support-guest-retry"]');
    expect(retry?.textContent).toBe('Try again');
    expect(calls.guestThread).toBe(1);

    answers = { guestThread: { ok: true, data: THREAD } };
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(host.querySelector('[data-testid="support-guest-ticket"]')).not.toBeNull());
    expect(calls.guestThread).toBe(2);
    expect(host.querySelector('[data-testid="support-guest-refusal"]')).toBeNull();
    expect(host.querySelector('[data-testid="support-guest-ticket"]')?.getAttribute('data-ticket-id')).toBe(THREAD.ticket.id);
    expect(host.textContent).toContain('TEST body');
    await unmount();
  });

  it('with the service unreachable it says the same, with Try again', async () => {
    answers = {};
    const { host, unmount } = await open();
    expect(host.querySelector('[data-testid="support-guest-refusal"]')?.textContent).toContain('Couldn’t load your request.');
    expect(host.querySelector('[data-testid="support-guest-retry"]')).not.toBeNull();
    await unmount();
  });

  it('after a reply was sent, a failed reload never says nothing was sent', async () => {
    answers = { guestThread: { ok: true, data: THREAD }, guestReply: { ok: true, data: {} } };
    const { host, unmount } = await open();
    answers.guestThread = { ok: false, reason: 'unreachable', message: 'TEST offline' };
    const box = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'TEST reply');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="support-guest-refusal"]')).not.toBeNull());
    expect(calls.guestReply).toBe(1);
    expect(host.textContent).toContain('Couldn’t load your request.');
    expect(host.textContent).not.toContain('Nothing was sent');
    await unmount();
  });
});
