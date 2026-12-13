// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let answers: Record<string, unknown> = {};

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../../session/session', () => {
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
  return { useApi: () => api, useSession: () => ({ userId: 'u-test', api }) };
});

const { AgentsRoom } = await import('./AgentsRoom');

let host: HTMLElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  answers = {};
});

async function draw() {
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => createRoot(host!).render(<AgentsRoom />));
  for (let i = 0; i < 3; i++) await act(async () => {});
  return host;
}

describe('#15111: /agents is drawn in the app design system', () => {
  // Catches: /agents falling back to the old kit. The journeys read its words and roles, which both looks carry, not the app scope.
  it('each stored agent is a row of the app system, and a parked one keeps its open key off with the blocker named in its Details', async () => {
    answers = {
      'agent.catalogue': {
        ok: true,
        data: [
          { agentId: 'navigator', name: null, purpose: null, enabled: true, version: 1 },
          { agentId: 'portfolio', name: null, purpose: null, enabled: true, version: 1 },
        ],
      },
      'own.list': { ok: true, data: [] },
      'own.shared_with_me': { ok: true, data: [] },
      'log.mine': { ok: true, data: [] },
    };
    const page = await draw();
    const scope = page.querySelector('[data-system="app"]');
    expect(scope?.querySelector('h1')?.textContent).toBe('Agents');
    const cards = [...scope!.querySelectorAll('article')];
    expect(cards.map((card) => card.querySelector('h3')?.textContent)).toEqual(['Navigator', 'Portfolio planner']);
    expect(scope!.querySelector('.lt-region, .lt-table')).toBeNull();
    const press = (within: Element, words: string) =>
      [...within.querySelectorAll('button')].find((button) => button.textContent === words)!;
    await act(async () => press(cards[1]!, 'Details').click());
    const open = press(page.querySelector('dialog')!, 'Open a session');
    expect(open.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(open.getAttribute('aria-describedby')!)?.textContent).toContain('No session can be opened');
  });

  // Catches: a panel of /agents left loading, or its retry key lost, when its read fails; the journeys run with every read answered.
  it("a read that failed shows the app system's message with Try again, and nothing is left loading", async () => {
    const page = await draw();
    const failures = [...page.querySelectorAll('[data-system="app"] [data-testid="failure"]')];
    expect(failures).toHaveLength(5);
    for (const failure of failures) expect(failure.querySelector('.app-fail button')?.textContent).toBe('Try again');
    expect(page.querySelector('[aria-busy="true"]')).toBeNull();
  });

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
  it('New agent and Connect your assistant are links to their rooms, and a click opens their sheet', async () => {
    const page = await draw();
    const links = (href: string) => [...page.querySelectorAll<HTMLAnchorElement>(`a[href="${href}"]`)];
    expect(links('/agents/new').map((link) => link.textContent)).toEqual(['New agent', 'New agent']);
    expect(links('/agents/connect').map((link) => link.textContent)).toContain('Assistant');
    for (const [href, title] of [
      ['/agents/new', 'New agent'],
      ['/agents/connect', 'Connect your assistant'],
    ] as const) {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      await act(async () => links(href)[0]!.dispatchEvent(click));
      expect(click.defaultPrevented).toBe(true);
      expect(page.querySelector('dialog')?.textContent).toContain(title);
    }
  });
});
