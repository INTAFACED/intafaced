// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SESSION = '33333333-3333-4333-8333-333333333333';
/** The service's answers by procedure path. */
const answers: Record<string, unknown> = {
  'agent.catalogue': {
    ok: true,
    data: [
      { agentId: 'navigator', name: null, purpose: null, enabled: true, version: 1 },
      { agentId: 'support', name: null, purpose: null, enabled: true, version: 1 },
    ],
  },
  // The Navigator session the person selected and left open, as the service keeps it across a reload.
  'session.selected': { ok: true, data: { sessionId: SESSION, agentId: 'navigator' } },
  'session.detail': {
    ok: true,
    data: {
      session: {
        id: SESSION,
        agentId: 'navigator',
        guardrailVersion: 1,
        status: 'open',
        metered: true,
        openedAt: '2026-12-01T00:00:00.000Z',
        closedAt: null,
      },
      assetId: 'USDT',
      windows: [],
      runs: [],
    },
  },
};

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../session/session', () => {
  const answer = async (_service: string, procedure: string) =>
    answers[procedure] ?? { ok: false, reason: 'unreachable', message: 'TEST: not answered here' };
  const api = {
    query: answer,
    mutate: answer,
    canWrite: () => true,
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
  return { useApi: () => api, useSession: () => ({ userId: 'u-test', api }) };
});

const { AgentsCatalogue } = await import('./AgentsCatalogue');
const { AgentsSections } = await import('./Agents');

let host: HTMLElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});

async function render() {
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(<AgentsCatalogue log={{ status: 'ready', data: [] }} reload={() => {}} onSession={() => {}} onCoach={() => {}} />),
  );
  return host;
}
const card = (page: HTMLElement, name: string) =>
  [...page.querySelectorAll('article')].find((a) => a.querySelector('h3')?.textContent === name)!;
const buttonIn = (el: HTMLElement, name: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) as HTMLButtonElement;
const compareBox = (el: HTMLElement) => el.querySelector('input[type="checkbox"]') as HTMLInputElement;

describe('the agent catalogue (J-agents-01 #2, #3)', () => {
  // Catches: the Compare table left open on one agent after an untick; the compared list is plain state, so no type says it needs two.
  it('closes the comparison once fewer than two agents are ticked (#14877)', async () => {
    const page = await render();
    await vi.waitFor(() => expect(card(page, 'Navigator')).toBeTruthy());
    await act(async () => compareBox(card(page, 'Navigator')).click());
    await act(async () => compareBox(card(page, 'Support helper')).click());
    await act(async () => buttonIn(page, 'Compare 2 agents').click());
    expect([...page.querySelectorAll('h2')].map((h) => h.textContent)).toContain('Compare agents');
    await act(async () => compareBox(card(page, 'Support helper')).click());
    expect(buttonIn(page, 'Pick two agents to compare').disabled).toBe(true);
    expect([...page.querySelectorAll('h2')].map((h) => h.textContent)).not.toContain('Compare agents');
  });

  // Catches: the workspace losing Run after a reload while the selected session is still open; the workspace's session is page state, so only a fresh render from the service's selection shows it.
  it('an open selected session keeps its workspace and Run after a reload (#14875)', async () => {
    host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<AgentsSections tab="Sessions" onTab={() => {}} />));
    const page = host;
    const id = await vi.waitFor(() => {
      const el = page.querySelector('[data-testid="session-id"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(id.textContent).toBe(SESSION);
    const workspace = id.closest('section')!;
    expect(buttonIn(workspace, 'Run')).toBeTruthy();
    expect(workspace.querySelector('textarea')).toBeTruthy();
  });

  // Catches: Details opening its panel far below the catalogue with focus left on the card; scroll and focus are behaviour no type or schema holds.
  it('Details brings the agent detail into view and moves focus to it (#14876)', async () => {
    const page = await render();
    await vi.waitFor(() => expect(card(page, 'Navigator')).toBeTruthy());
    const detail = [...page.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === 'Agent detail')!;
    const scrolled = vi.fn();
    detail.scrollIntoView = scrolled;
    const details = buttonIn(card(page, 'Navigator'), 'Details');
    details.focus();
    await act(async () => details.click());
    expect(scrolled).toHaveBeenCalled();
    expect(document.activeElement).toBe(detail);
  });
});
