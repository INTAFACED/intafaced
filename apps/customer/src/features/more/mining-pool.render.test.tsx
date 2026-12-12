import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { SessionProvider } from '../session';
import { PoolConnectView } from './MiningPool';
import { ConnectView } from './mining-room/MiningRoom';

const html = (node: React.ReactNode) => renderToStaticMarkup(<SessionProvider>{node}</SessionProvider>);
const noop = () => undefined;

describe('connect your miner', () => {
  it('shows host:port as stored, and the account id as its short reference with the whole id beside it', () => {
    const data = {
      host: 'pool.intafaced.com',
      port: '3999',
      secureUrl: null,
      accountId: '8a96885b-cd8f-4a1e-9b1c-0123456789ab',
      workerNamePattern: 'TEST.{worker}',
    };
    const out = html(<PoolConnectView read={{ resource: { status: 'ready', data }, reload: noop }} />);
    expect(out).toContain('data-testid="mining-pool-address" lang="und" dir="ltr">pool.intafaced.com:3999<');
    expect(out).toContain('data-testid="mining-account-id" lang="und" dir="ltr" title="8a96885b-cd8f-4a1e-9b1c-0123456789ab">8A96885B<');
    expect(out).toContain('data-testid="mining-worker-name" lang="und" dir="ltr">Type your rig name');
    expect(out).not.toContain('{worker}');
    expect(out).toMatch(/aria-label="Copy worker name" disabled/);
    expect(out).not.toContain('mining-secure-address');
  });

  it("a test machine's own address is named in words, never printed as a host to trust", () => {
    for (const host of ['127.0.0.1', '198.51.100.1', 'pool.official-test.invalid', 'localhost']) {
      const data = { host, port: '3999', secureUrl: `stratum+ssl://${host}:4000`, accountId: 'a', workerNamePattern: null };
      const out = html(<PoolConnectView read={{ resource: { status: 'ready', data }, reload: noop }} />);
      expect(out).toContain(
        `data-testid="mining-pool-address" lang="und" dir="ltr" title="${host}:3999">TEST address on this test machine`,
      );
      expect(out).toContain(`data-testid="mining-secure-address" lang="und" dir="ltr" title="stratum+ssl://${host}:4000">TEST address`);
      expect(out).toContain('aria-label="Copy pool address"');
    }
  });

  it("the /mining room reads the same way: a test machine's address in words, the account id as its short reference", () => {
    const data = {
      host: '127.0.0.1',
      port: '3999',
      secureUrl: null,
      accountId: '8a96885b-cd8f-4a1e-9b1c-0123456789ab',
      workerNamePattern: null,
    };
    const out = html(<ConnectView read={{ resource: { status: 'ready', data }, reload: noop }} />);
    expect(out).toContain('title="127.0.0.1:3999">TEST address on this test machine');
    expect(out).toContain('title="8a96885b-cd8f-4a1e-9b1c-0123456789ab">8A96885B<');
    expect(out).not.toMatch(/>127\.0\.0\.1|>8a96885b-/);
  });
});
