// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// J-more-catalogue-01 #5: in the simulated view (/token/governance?simulated=true) the Delegate control answers the paper
// refusal and `token.delegate` never leaves the browser; in the live room the same press sends the write.
const asked: string[] = [];

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../session/session', () => {
  const api = {
    async call(record: { path: string }) {
      asked.push(record.path);
      return record.path === 'delegation'
        ? { ok: true, data: {} }
        : { ok: false, reason: 'forbidden', code: 'token.delegation_unavailable', message: 'TEST refused by the service' };
    },
  };
  return { useApi: () => api, useSession: () => ({ userId: 'u-test' }) };
});

const { GovernanceDelegation } = await import('./GovernanceRoom');
const { PaperRoom } = await import('./paper-mode');

async function pressDelegate(paper: boolean) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <PaperRoom paper={paper} liveHref="/token/governance">
        <GovernanceDelegation />
      </PaperRoom>,
    ),
  );
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Delegate');
  if (!button) throw new Error('no Delegate control');
  await act(async () => button.click());
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
  const alert = host.querySelector('[role="alert"]')?.textContent;
  await act(async () => root.unmount());
  host.remove();
  return alert;
}

beforeEach(() => {
  asked.length = 0;
});

describe('/token/governance delegation in the simulated view', () => {
  it('?simulated=true: Delegate answers the paper refusal and sends no write', async () => {
    const alert = await pressDelegate(true);
    expect(asked).not.toContain('delegate');
    expect(alert).toContain('This is a simulated view, so the action was not sent. Open the live room to act.');
  });

  it('the live room: the same press sends token.delegate and shows the service refusal', async () => {
    const alert = await pressDelegate(false);
    expect(asked).toContain('delegate');
    expect(alert).not.toContain('simulated view');
  });
});
