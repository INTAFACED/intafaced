// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The service's answers by procedure path. */
let answers: Record<string, unknown> = {};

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

const { AgentRunPage, BackgroundRunStart } = await import('./AgentRun');
const { AgentsSections } = await import('./Agents');
const { agentRefusal } = await import('./AgentsCatalogue');

let host: HTMLElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  answers = {};
});

async function render(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return host;
}

describe('the Agents room words a refusal, never the bare service code', () => {
  it('Run in the background refused for blank run limits says why in words, its code only as the labelled reference', async () => {
    answers = { 'run.background.start': { ok: false, reason: 'error', message: 'agents.session_run_unset' } };
    const page = await render(
      <BackgroundRunStart sessionId="TEST-session" task="TEST-task" ask="TEST ask" disabled={false} background onBackground={() => {}} />,
    );
    const run = [...page.querySelectorAll('button')].find((b) => b.textContent === 'Run')!;
    await act(async () => run.click());
    const alert = await vi.waitFor(() => page.querySelector('[role="alert"]')!);
    expect(alert.textContent).toContain('Background runs are closed: their step limits are not set');
    expect(alert.textContent).not.toMatch(/Refused:\s*agents\./);
    expect(alert.querySelector('[data-testid="refusal-reference"]')?.textContent).toContain('agents.session_run_unset');
  });

  it('a guardrail refusal (agents.refused.session_closed) reads as its words', async () => {
    answers = { 'run.background.start': { ok: false, reason: 'error', message: 'agents.refused.session_closed' } };
    const page = await render(
      <BackgroundRunStart sessionId="TEST-session" task="TEST-task" ask="TEST ask" disabled={false} background onBackground={() => {}} />,
    );
    await act(async () => [...page.querySelectorAll('button')].find((b) => b.textContent === 'Run')!.click());
    const alert = await vi.waitFor(() => page.querySelector('[role="alert"]')!);
    expect(alert.textContent).toContain('The session is closed');
  });

  it('the coach that cannot ground a request says why in words, not curriculum_empty', async () => {
    answers = { 'coach.session': { ok: true, data: { status: 'refuse', reason: 'curriculum_empty' } } };
    const page = await render(<AgentsSections tab="Coach" onTab={() => {}} />);
    const note = await vi.waitFor(() =>
      [...page.querySelectorAll('[role="status"]')].find((p) => p.textContent?.includes('cannot ground'))!,
    );
    expect(note.textContent).toContain('the library has no lessons to cite');
    expect(note.textContent).not.toContain('curriculum_empty');
  });

  it('a run page whose run ended on a failure says why in words, its code only as the labelled reference', async () => {
    const runId = '11111111-1111-4111-8111-111111111111';
    answers = {
      'run.background.get': {
        ok: true,
        data: {
          runId,
          sessionId: '22222222-2222-4222-8222-222222222222',
          agentId: 'TEST-agent',
          task: 'TEST-task',
          ask: 'TEST ask',
          followUps: [],
          notice: 'inapp',
          state: 'failed',
          stepsTotal: 1,
          failureCode: 'agents.provider_failed',
          resumedAt: null,
          finishedAt: '2026-12-06T00:00:00.000Z',
          reply: null,
          steps: [],
          stop: null,
          createdAt: '2026-12-06T00:00:00.000Z',
          updatedAt: '2026-12-06T00:00:00.000Z',
        },
      },
    };
    const page = await render(<AgentRunPage runId={runId} />);
    const alert = await vi.waitFor(() => page.querySelector('[role="alert"]')!);
    expect(alert.textContent).toContain('The run ended on a refusal: The engine did not answer; nothing was charged for it');
    expect(alert.querySelector('[data-testid="refusal-reference"]')?.textContent).toContain('agents.provider_failed');
  });

  it('a Runs or Activity row refused by the spend cap reads as words; an unknown code as a plain refusal; a sentence as itself', () => {
    expect(agentRefusal('agents.refused.spend_limit')).toEqual({
      words: 'Its worst case would pass the spend cap',
      code: 'agents.refused.spend_limit',
    });
    expect(agentRefusal('agents.something_new')).toEqual({ words: 'The agent service refused this', code: 'agents.something_new' });
    expect(agentRefusal('TEST: a sentence the service wrote.')).toEqual({ words: 'TEST: a sentence the service wrote.', code: null });
  });
});
