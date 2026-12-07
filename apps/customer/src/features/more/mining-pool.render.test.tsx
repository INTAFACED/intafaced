import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { SessionProvider } from '../session';
import { MinerSecretView, MiningPoolStatus, PoolConnectView, PoolProbeView, workerNameFor } from './MiningPool';
import type { ApiResult } from '../../shared/api';
import { ConnectView } from './mining-room/MiningRoom';

const html = (node: React.ReactNode) => renderToStaticMarkup(<SessionProvider>{node}</SessionProvider>);
const noop = () => undefined;
const refused = (code: string): Extract<ApiResult<never>, { ok: false }> => ({
  ok: false,
  reason: 'error',
  message: code,
  code,
  status: 412,
});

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
    // No rig typed yet: the worker name is not made up from the bare pattern, and its copy button is off.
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

  it('a published secure address is shown to copy as stored', () => {
    const data = {
      host: 'h',
      port: '1',
      secureUrl: 'stratum+ssl://TEST:4000',
      accountId: 'a',
      workerNamePattern: null,
    };
    const out = html(<PoolConnectView read={{ resource: { status: 'ready', data }, reload: noop }} />);
    expect(out).toContain('data-testid="mining-secure-address" lang="und" dir="ltr">stratum+ssl://TEST:4000<');
    expect(out).toContain('data-testid="mining-worker-name" lang="und" dir="ltr">Not set<');
  });

  it('fills the published worker pattern with the rig name, and invents none without a pattern', () => {
    expect(workerNameFor('TEST.{worker}', 'Rig-A')).toBe('TEST.Rig-A');
    expect(workerNameFor(null, 'Rig-A')).toBeNull();
    expect(workerNameFor('TEST.{worker}', '')).toBeNull();
    expect(workerNameFor('TEST.fixed', '')).toBe('TEST.fixed');
  });
});

describe('miner secret', () => {
  const issue = vi.fn();

  it('a secret just issued is shown once to copy; an earlier one only says when it was issued', () => {
    const secret = `msk_${'A'.repeat(43)}`;
    const ready = { resource: { status: 'ready' as const, data: { issuedAt: '2026-10-29T10:00:00.000Z' } }, reload: noop };
    const fresh = html(<MinerSecretView read={ready} issue={issue} initial={{ secret, issuedAt: '2026-10-29T10:00:00.000Z' }} />);
    expect(fresh).toContain(`data-testid="mining-miner-secret" lang="und" dir="ltr">${secret}<`);
    expect(fresh).toContain('shown only this once');
    const later = html(<MinerSecretView read={ready} issue={issue} />);
    expect(later).not.toContain(secret);
    expect(later).toContain('data-state="issued"');
    expect(later).toContain('Issue a new miner secret');
    expect(issue).not.toHaveBeenCalled();
  });
});

describe('reachability test', () => {
  const probe = (result: 'reachable' | 'refused' | 'timed_out') => ({ result, roundTripMs: '1000', viewpoint: 'pool_network' as const });

  it('a timed-out press says "Timed out" with its label, never a success', () => {
    const out = html(<PoolProbeView state={{ status: 'done', probe: probe('timed_out') }} onPress={noop} />);
    expect(out).toContain('data-result="timed_out"');
    expect(out).toContain('Timed out after 1000 ms');
    expect(out).toContain('Tested from the pool’s own network');
    expect(out).not.toContain('Reached in');
  });

  it('a refused press says not reached', () => {
    const out = html(<PoolProbeView state={{ status: 'done', probe: probe('refused') }} onPress={noop} />);
    expect(out).toContain('Not reached');
    expect(out).not.toContain('Reached in');
  });

  it('past the owner limit the typed limit refusal shows as an alert, and the last result stays', () => {
    const out = html(
      <PoolProbeView
        state={{ status: 'failed', failure: refused('mining.probe_limit_reached'), last: probe('timed_out') }}
        onPress={noop}
      />,
    );
    expect(out).toContain('role="alert" data-code="mining.probe_limit_reached"');
    expect(out).toContain('too many connection tests');
    expect(out).toContain('Timed out after 1000 ms');
  });

  it('a code that is not a known refusal is a plain failure, never a copy lookup', () => {
    const out = html(<PoolProbeView state={{ status: 'failed', failure: refused('constructor'), last: null }} onPress={noop} />);
    expect(out).not.toContain('data-code="constructor"');
  });
});

describe('pool status', () => {
  it('says answering only when the pool replied, and not answering when it did not', () => {
    const health = {
      ok: true as const,
      service: 'svc-mining-pool' as const,
      ledger: { status: 'configured' as const, code: 'x' },
      pg: { status: 'configured' as const, code: 'x' },
      jobs: [],
    };
    expect(
      html(
        <MiningPoolStatus
          probe={{ state: { status: 'idle' }, press: noop }}
          health={{ resource: { status: 'ready', data: health }, reload: noop }}
        />,
      ),
    ).toContain('data-state="answering">Answering');
    expect(
      html(
        <MiningPoolStatus
          probe={{ state: { status: 'idle' }, press: noop }}
          health={{ resource: { status: 'failed', failure: refused('x') }, reload: noop }}
        />,
      ),
    ).toContain('data-state="silent">Not answering');
  });
});
