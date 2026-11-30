// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { OwnAgent } from '@intafaced/contracts/agents-own';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The service's answers by procedure, and how often each was read. */
let answers: Record<string, unknown>;
const reads: Record<string, number> = {};

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../session/session', () => {
  const answer = async (_service: string, procedure: string) => {
    reads[procedure] = (reads[procedure] ?? 0) + 1;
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
  return { useApi: () => api, useSession: () => ({ userId: 'u-test' }) };
});

const { OwnAgentPage } = await import('./AgentBuilder');

const AGENT: OwnAgent = {
  id: '11111111-1111-4111-8111-111111111111',
  template: 'TEST',
  name: 'TEST agent',
  instructions: '',
  tools: [],
  perSessionCap: null,
  version: 1,
  state: 'draft',
  findings: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};
const RUN = {
  id: '22222222-2222-4222-8222-222222222222',
  ask: 'TEST ask',
  mode: 'test',
  cost: '0',
  label: 'TEST',
  startedAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};
const running = { ...RUN, state: 'running', stepsDone: 29, stepsTotal: 6000, stopCode: null };
const stopped = { ...RUN, state: 'stopped', stepsDone: 30, stepsTotal: 6000, stopCode: 'agents.agent.quarantined' };

const row = (host: HTMLElement) => host.querySelector(`[data-background-run="${RUN.id}"]`)?.textContent ?? '';

describe('the Runs panel while a background run is going (#7533)', () => {
  it('reads the run again until it ends, so a run stopped at its next step reads Stopped without a reload, then stops reading', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    try {
      answers = {
        'own.get': { ok: true, data: AGENT },
        'own.runs': { ok: true, data: [] },
        'own.backgroundRuns': { ok: true, data: [running] },
      };
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      await act(async () => root.render(<OwnAgentPage id={AGENT.id} />));
      await act(async () => vi.advanceTimersByTimeAsync(0));
      const tab = [...host.querySelectorAll<HTMLElement>('[role="tab"], button')].find((el) => el.textContent === 'Runs');
      expect(tab).toBeDefined();
      await act(async () => tab!.click());
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(row(host)).toContain('Running in the background (TEST): step 29 of 6000');

      // svc-agents stops the run at its next step (the agent was quarantined): the panel says so without a reload.
      answers['own.backgroundRuns'] = { ok: true, data: [stopped] };
      await act(async () => vi.advanceTimersByTimeAsync(3000));
      expect(row(host)).toContain('Stopped: agent quarantined');
      expect(row(host)).toContain('agents.agent.quarantined');

      // Nothing is running any more: the panel stops reading.
      const settled = reads['own.backgroundRuns'];
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(reads['own.backgroundRuns']).toBe(settled);
      await act(async () => root.unmount());
    } finally {
      vi.useRealTimers();
    }
  });
});
