// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { TestSessionProvider } from '../../session';
import { SandboxPage } from './SandboxRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SANDBOX_ID = '11111111-1111-4111-8111-111111111111';

function makeApi() {
  let amount = '0';
  let version = 0;
  const balance = () => ({
    sandboxId: SANDBOX_ID,
    label: 'TEST' as const,
    asset: 'USDT' as const,
    amount,
    version,
    fundAmount: '1000',
    resetsPerDay: 5,
    resetsToday: 0,
  });

  const client = {
    call: async (record: { path: string }) => {
      if (record.path === 'developerSandboxes.get') {
        return {
          ok: true,
          data: {
            sandbox: { id: SANDBOX_ID, name: 'development', createdAt: '2026-12-01T00:00:00.000Z' },
            baseUrl: 'https://sandbox.intafaced.test',
            keys: [],
          },
        };
      }
      if (record.path === 'sandboxFunds.balance') {
        return { ok: true, data: balance() };
      }
      if (record.path === 'sandboxFunds.fund') {
        amount = '1000';
        version += 1;
        return { ok: true, data: { ...balance(), replayed: false } };
      }
      return { ok: false, reason: 'error', message: `unexpected ${record.path}` };
    },
  };
  return client;
}

const flush = async () => {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

describe('SandboxRoom balance display (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: SandboxRoom dropping the (sandbox) qualifier or data-money-mode="test" isolation attribute, or leaking visible "TEST" from read.label; types, schemas, and lint allow rendering bare "{amount} {asset}" or "{read.label}" directly.
  it('renders sandbox balance with (sandbox) label, data-money-mode="test" from read.label, and zero visible TEST after funding (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const api = makeApi();
    try {
      await act(async () => {
        root.render(
          <TestSessionProvider value={{ api, userId: 'user-1' }}>
            <SandboxPage id={SANDBOX_ID} />
          </TestSessionProvider>,
        );
      });
      await flush();

      const before = host.querySelector('[data-testid="sandbox-balance"]');
      expect(before?.textContent).toBe('0 USDT (sandbox)');
      expect(before?.getAttribute('data-balance')).toBe('0');
      expect(before?.getAttribute('data-money-mode')).toBe('test');
      expect(before?.textContent).not.toMatch(/\bTEST\b/i);

      const fundButton = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Fund sandbox');
      expect(fundButton).toBeTruthy();
      await act(async () => {
        fundButton!.click();
      });
      await flush();

      const after = host.querySelector('[data-testid="sandbox-balance"]');
      expect(after?.textContent).toBe('1000 USDT (sandbox)');
      expect(after?.getAttribute('data-balance')).toBe('1000');
      expect(after?.getAttribute('data-money-mode')).toBe('test');
      expect(after?.textContent).not.toMatch(/\bTEST\b/i);
      expect(host.textContent).not.toMatch(/\bTEST\b/);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});
