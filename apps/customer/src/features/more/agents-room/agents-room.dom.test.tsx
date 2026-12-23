// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { TestWalletProvider } from '../../protocol/wallet/WalletProvider';
import { TestSessionProvider } from '../../session';
import { AgentsRoom } from './AgentsRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let answers: Record<string, unknown> = {};

const answer = async (path: string, input?: unknown) =>
  (typeof answers[path] === 'function' ? answers[path](input) : answers[path]) ?? {
    ok: false,
    reason: 'unreachable',
    message: 'TEST: not answered here',
  };
const api = {
  canWrite: () => true,
  call: (record: { path: string }, input?: unknown) => answer(record.path, input),
  query: (_: string, path: string) => answer(path),
  rest: (path: string) => answer(path),
};

let host: HTMLElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  answers = {};
});

async function draw(wallet: Parameters<typeof TestWalletProvider>[0]['value'] = {}) {
  host = document.createElement('div');
  document.body.append(host);
  await act(async () =>
    createRoot(host!).render(
      <TestSessionProvider value={{ userId: 'u-test', api }}>
        <TestWalletProvider value={wallet}>
          <AgentsRoom />
        </TestWalletProvider>
      </TestSessionProvider>,
    ),
  );
  for (let i = 0; i < 3; i++) await act(async () => {});
  return host;
}

describe('#15111: /agents is drawn in the app design system', () => {
  // Catches: /agents falling back to the old kit. The journeys read its words and roles, which both looks carry, not the app scope.
  // Catches: a panel of /agents left loading, or its retry key lost, when its read fails; the journeys run with every read answered.
  // Catches: a person who types a cap and a first move for an account the venue won't open for their wallet yet.
  // Catches: Pause all leaving an agent running, or pausing one twice: each running agent gets one pause, then the key resumes.
  it('Pause all pauses every running agent once, and then offers to resume them', async () => {
    const own = (id: string, template: string) => ({ id, template, name: '', state: 'draft', version: 1 });
    const status = { a: 'active', b: 'paused' } as Record<string, string>;
    const paused: unknown[] = [];
    answers = {
      'own.list': { ok: true, data: [own('a', 'grid-trader'), own('b', 'dca-buyer')] },
      'own.status': (input: { id: string }) => ({ ok: true, data: { status: status[input.id] } }),
      'own.pause': (input: { id: string; paused: boolean }) => {
        paused.push(input);
        status[input.id] = input.paused ? 'paused' : 'active';
        return { ok: true, data: { status: status[input.id] } };
      },
    };
    const page = await draw();
    const press = (words: string) => [...page.querySelectorAll('button')].find((button) => button.textContent === words)!;
    expect(press('Pause all'), 'a Pause all key').toBeTruthy();
    await act(async () => press('Pause all').click());
    for (let i = 0; i < 3; i++) await act(async () => {});
    expect(paused).toEqual([{ id: 'a', paused: true }]);
    expect(page.textContent).toContain('Grid trader');
    expect(press('Resume all')).toBeTruthy();
  });

  // Catches: the only ways to /agents/new and /agents/connect being buttons, so no link reaches either room and the count
  // drops every step on them (Real-app journeys run 25017). A plain click still opens the drawn sheet, in place.
});
