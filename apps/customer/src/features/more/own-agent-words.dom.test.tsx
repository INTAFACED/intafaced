// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const { Refusal } = await import('./agent-room/own-agent');
const { toolWords } = await import('./AgentGuardrails');
const { agentGuardrailsCopy } = await import('./agent-guardrails-copy');
const { Activity } = await import('./Agents');

async function draw(node: ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  await act(async () => createRoot(host).render(node));
  return host;
}

/** Every service code on the page sits inside the labelled support reference, never bare beside the words. */
function codesOnlyAsReference(host: HTMLElement, code: string) {
  const reference = host.querySelector('[data-testid="refusal-reference"]');
  expect(reference?.textContent).toBe(`Reference · ${code}`);
  for (const node of host.querySelectorAll('[lang="zxx"], code'))
    expect(node.closest('[data-testid="refusal-reference"]'), node.outerHTML).not.toBeNull();
}

describe("an own agent's screens word what the service sends (#14198)", () => {
  it('a limit refused for a blank cap says so in words, the code only as its reference', async () => {
    const host = await draw(<Refusal code="agents.spend.cap_unset" />);
    expect(host.textContent).toMatch(/^Set this agent/);
    codesOnlyAsReference(host, 'agents.spend.cap_unset');
  });

  it("a limit above the agent's own cap names the cap, the code only as its reference", async () => {
    const host = await draw(<Refusal code="agents.spend.above_agent_cap" cap="1" asset="USDT" />);
    expect(host.textContent).toContain('1 USDT');
    codesOnlyAsReference(host, 'agents.spend.above_agent_cap');
  });

  it('names a tool that moves value in words, never by its code', () => {
    const t = agentGuardrailsCopy.forLocale('en').t;
    expect(toolWords(t, 'ledger.transfer')).toBe('Transfer funds');
    expect(toolWords(t, 'pay.route.change')).toBe('Change a payment route');
    expect(toolWords(t, 'bank.transfer')).toBe('Send a bank transfer');
    expect(toolWords(t, 'support.kb.search')).toBe('Search help articles');
  });

  it('the run log shows a readable time and the action in words', async () => {
    const at = '2026-12-05T19:29:45.407Z';
    const host = await draw(
      <Activity
        rows={[
          {
            id: 'TEST-action',
            agentId: 'scanner',
            sessionId: 'TEST-session',
            sequence: 0,
            kind: 'session_open',
            status: 'executed',
            occurredAt: at,
            cost: '0',
          } as Parameters<typeof Activity>[0]['rows'][number],
        ]}
      />,
    );
    const row = host.querySelector('tbody tr') ?? host.querySelector('tr:last-child')!;
    expect(row.textContent).toContain('Session opened');
    expect(row.textContent).not.toContain('session_open');
    expect(row.textContent).not.toContain(at);
    expect(row.querySelector('time')?.getAttribute('dateTime')).toBe(at);
    expect(row.textContent).not.toContain('supplied by log');
  });
});
