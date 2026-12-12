// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = '11111111-1111-4111-8111-111111111111';
let answers: Record<string, unknown> = {};
const sent: string[] = [];

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../../session/session', () => {
  const answer = async (path: string) => {
    sent.push(path);
    return answers[path] ?? { ok: false, reason: 'unreachable', message: 'TEST: not answered here' };
  };
  const api = {
    canWrite: () => true,
    call: (record: { path: string }) => answer(record.path),
    query: (_: string, path: string) => answer(path),
    rest: (path: string) => answer(path),
  };
  return { useApi: () => api, useSession: () => ({ userId: 'u-test', api }) };
});

const { OwnAgentRoom } = await import('./OwnAgentRoom');

const ok = (data: unknown) => ({ ok: true, data });
const now = new Date().toISOString();
function world(status: string) {
  answers = {
    'own.get': ok({
      id: ID,
      template: 'service-starter',
      name: 'TEST BTC helper',
      instructions: 'TEST',
      tools: [],
      perSessionCap: '1',
      version: 1,
      state: 'published',
      findings: [],
      createdAt: now,
      updatedAt: now,
    }),
    'own.status': ok({ status }),
    'own.pause': ok({ status: 'paused' }),
    'own.limits.get': ok({
      limits: { perCall: '5', perSession: '25', perPeriod: '400', period: 'month' },
      agentCap: null,
      effectivePerSession: '25',
      overageGrace: null,
      assetId: 'USDC',
    }),
    'own.runs': ok([
      {
        sessionId: '66666666-6666-4666-8666-666666666666',
        task: 'trade.quote',
        refusalCode: null,
        cost: '0.06',
        assetId: 'USDC',
        occurredAt: now,
        messageParams: {},
        sequence: 148,
        status: 'executed',
        tool: null,
        requestId: null,
      },
    ]),
    [`/venue/own-agents/${ID}/orders`]: ok({ orders: [] }),
    [`/venue/own-agents/${ID}/allowances`]: ok({ allowances: [] }),
  };
}

let host: HTMLElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  answers = {};
  sent.length = 0;
});

async function draw() {
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => createRoot(host!).render(<OwnAgentRoom id={ID} />));
  for (let i = 0; i < 3; i++) await act(async () => {});
  return host;
}
const press = (within: Element, words: string) => [...within.querySelectorAll('button')].find((button) => button.textContent === words)!;

describe('#15412: one agent is the drawn screen', () => {
  // Catches: the agent page falling back to its old tabs, or a drawn panel left out.
  it('shows the drawn panels in order from their reads, Pause pauses it and turns into Resume, and Change opens its Limits one tap away', async () => {
    world('active');
    const page = await draw();
    expect(page.querySelector('[data-system="app"] h1')?.textContent).toBe('TEST BTC helper');
    expect([...page.querySelectorAll('h2.app-head')].map((h) => h.firstChild?.textContent)).toEqual([
      'Profit and loss',
      'Orders it placed',
      'Runs',
      'Limits',
      'Allowance and access',
      'Rules',
      'Identity',
    ]);
    expect(page.querySelector('[role="group"][aria-label="Agent pages"]')).toBeNull();
    expect(page.textContent).toContain('400.00 USDC');
    expect(page.textContent).toContain('Run 148');
    await act(async () => press(page, 'Pause').click());
    for (let i = 0; i < 2; i++) await act(async () => {});
    expect(sent).toContain('own.pause');
    expect(page.textContent).toContain('Paused. No run or order starts until you resume it.');
    await act(async () => press(page, 'Change').click());
    const pages = page.querySelector('[role="group"][aria-label="Agent pages"]');
    expect(pages).not.toBeNull();
    expect(pages!.querySelector('[aria-pressed="true"], [aria-current="true"]')?.textContent).toBe('Limits');
  });
});
