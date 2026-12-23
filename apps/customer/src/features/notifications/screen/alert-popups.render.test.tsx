// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOTIFY_ANSWER_WAIT, NOTIFY_LIST } from '@intafaced/contracts/notify-notify-procedures';
import { ToastProvider, useToastIfAny } from '@intafaced/ui/lit';
import { useMessagesHere } from '../../../shared/messages-here';
import { TestSessionProvider } from '../../session';
import { AlertPopups } from './AlertPopups';
import { waitTries } from './wait-list';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse('2026-12-23T10:20:00.000Z');
const WAIT = '22222222-2222-4222-8222-222222222222';
const notice = {
  id: '11111111-1111-4111-8111-111111111111',
  userId: 'u1',
  kind: 'trade.wait.ready',
  title: 'Your order is waiting for you',
  body: 'BTC reached 44,000. Nothing was sent.',
  params: { waitId: WAIT },
  href: '/trade/futures?symbol=BTC-PERP',
  readAt: null as string | null,
  createdAt: new Date(NOW - 60_000).toISOString(),
};
const asked: unknown[] = [];
/** Our service counts the order as taken by this try. */
const service = { answer: null as string | null, by: null as string | null };
const api = {
  call: async (record: unknown, input: { answer?: string; by?: string }) => {
    if (record === NOTIFY_LIST) return { ok: true, data: { items: notice.readAt === null ? [notice] : [], nextCursor: null } };
    if (record !== NOTIFY_ANSWER_WAIT) return { ok: true, data: { updated: 1 } };
    asked.push(input);
    if (input.answer === 'not_sent' && input.by === service.by) Object.assign(service, { answer: null, by: null });
    else if (input.answer === 'passed') service.answer ??= 'passed';
    return { ok: true, data: { alert: { wait: { ...service } } } };
  },
};

let host: HTMLDivElement;
let root: Root;
let person = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  localStorage.clear();
  asked.length = 0;
  Object.assign(service, { answer: null, by: null });
  person += 1;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

function Room() {
  useMessagesHere(useToastIfAny());
  return null;
}
const show = (inRoom: boolean) =>
  act(async () =>
    root.render(
      <TestSessionProvider value={{ api, userId: `u${person}` }}>
        <ToastProvider closeLabel="Dismiss">
          <AlertPopups />
          {inRoom ? (
            <ToastProvider stack closeLabel="Dismiss">
              <Room />
            </ToastProvider>
          ) : null}
        </ToastProvider>
      </TestSessionProvider>,
    ),
  );
const asks = () => [...document.querySelectorAll('[data-slot="toast"]')].filter((one) => one.textContent?.includes(notice.title));
const inPile = () => asks().map((one) => one.closest('[data-slot="toast-region"]')!.hasAttribute('data-stack'));

// Catches: questions of orders that waited, one under the other over the middle of the desk’s chart, beside the desk’s own messages; and one
// that is lost when the person leaves the desk before they answered.
it('a question stands in the pile of the room that has one, and goes along when the person leaves it', async () => {
  await show(true);
  await act(async () => await vi.waitFor(() => expect(inPile()).toEqual([true])));
  await show(false);
  await act(async () => await vi.waitFor(() => expect(inPile()).toEqual([false])));
  await show(true);
  await act(async () => await vi.waitFor(() => expect(inPile()).toEqual([true])));
});

// Catches: “Let it pass” that says the order was answered before, because a try from this browser that sent nothing still has it.
it('“Let it pass” passes an order that a lost try from here still holds', async () => {
  Object.assign(service, { answer: 'opened', by: 'try-1' });
  waitTries(`u${person}`).put({ id: WAIT, by: 'try-1', at: NOW, is: 'unsent', told: true, proof: null });
  await show(false);
  await act(async () => await vi.waitFor(() => expect(asks()).toHaveLength(1)));
  await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Let it pass')!.click());
  await act(async () => await vi.waitFor(() => expect(document.body.textContent).toContain('Taken off your list')));
  expect(service.answer).toBe('passed');
});
