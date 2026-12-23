// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import { TestSessionProvider } from '../../session';
import { useVenueMode } from '../../trade';

vi.mock('./Portfolio', () => ({ default: () => <p>Verify your identity first</p> }));
vi.mock('./WhereItSits', () => ({ WhereItSits: () => <p>The full Money page</p> }));
vi.mock('../move/MoveMoneySheet', () => ({
  MoveMoneySheet: () => {
    useVenueMode();
    return <div data-testid="move-money-sheet">Move money</div>;
  },
}));
import { MoneyRoom } from './MoneyRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const UP = { enabled: true, available: true, test: true, chainId: 421614, venue: { id: 'test-venue', displayName: 'TEST venue' } };
const SHUT = { enabled: true, available: false, refusal: { code: 'venue_down', detail: 'TEST: the venue is down' } };
const OLDER = 'Verify your identity first';
const FULL = 'The full Money page';
const UNREAD = 'Your trading account can’t be read right now.';

type Answer = (result: ApiResult<unknown>) => void;
let answers: Answer[] = [];
const rest = () => new Promise<ApiResult<unknown>>((resolve) => answers.push(resolve));
const session = { userId: 'u1', session: { accessToken: 'TEST' }, api: { rest, canWrite: () => true } };

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const answer = (result: ApiResult<unknown>) => act(async () => answers.shift()!(result));

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-23T00:00:00Z') });
  answers = [];
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={session as never}>
        <MoneyRoom />
      </TestSessionProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

// Catches: a person who isn't verified told to verify first, with no balance, because the trading account's state was slow or unreadable (#16679); every branch is a valid room, so types and lint can't tell them apart.
it('Money waits for the trading account, then opens the full page', async () => {
  expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(host.textContent).not.toContain(OLDER);
  await answer({ ok: true, data: UP });
  expect(host.textContent).toBe(FULL);
});

it.each<[string, ApiResult<unknown>, number]>([
  ['the read is refused', authoredRefusal('unauthorized', { key: 'serviceRefusal' }, 401), 0],
  ['the account says it is not available', { ok: true, data: SHUT }, 0],
  ['the service does not answer', authoredRefusal('unreachable', { key: 'gatewayUnreachable' }, 503), 3_000],
])('Money names the trading account and asks again on a press when %s', async (_label, failed, wait) => {
  await answer(failed);
  await act(async () => void vi.advanceTimersByTime(wait));
  expect(host.textContent).toContain(UNREAD);
  expect(host.textContent).not.toContain(OLDER);
  answers = [];
  const again = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Try again');
  await act(async () => again!.click());
  expect(host.textContent).not.toContain(UNREAD);
  await answer({ ok: true, data: UP });
  expect(host.textContent).toBe(FULL);
});

// Catches: a second long-lived useVenueMode consumer (such as BetaAccessSync) keeping a failed entry alive so Try again in MoneyRoom does not re-read.
it('re-reads when Try again remounts MoneyRoom even while another useVenueMode consumer stays mounted', async () => {
  function LongLivedConsumer() {
    useVenueMode();
    return null;
  }
  act(() => root.unmount());
  answers = [];
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={session as never}>
        <LongLivedConsumer />
        <MoneyRoom />
      </TestSessionProvider>,
    ),
  );
  expect(answers).toHaveLength(1);
  await answer(authoredRefusal('unauthorized', { key: 'serviceRefusal' }, 401));
  expect(host.textContent).toContain(UNREAD);
  answers = [];
  const again = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Try again');
  await act(async () => again!.click());
  expect(host.textContent).not.toContain(UNREAD);
  expect(answers).toHaveLength(1);
  await answer({ ok: true, data: UP });
  expect(host.textContent).toBe(FULL);
});

// Catches: mounting MoveMoneySheet (which also calls useVenueMode) when /venue/status returned 401 resetting the shared entry to checking and looping without backoff.
it('keeps MoveMoneySheet mounted without re-requesting status when /venue/status answers 401', async () => {
  act(() => root.unmount());
  answers = [];
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={session as never}>
        <MoneyRoom move />
      </TestSessionProvider>,
    ),
  );
  expect(answers).toHaveLength(1);
  await answer(authoredRefusal('unauthorized', { key: 'serviceRefusal' }, 401));
  expect(host.textContent).toContain(UNREAD);
  expect(host.querySelector('[data-testid="move-money-sheet"]')).not.toBeNull();
  expect(answers).toHaveLength(0);
});
