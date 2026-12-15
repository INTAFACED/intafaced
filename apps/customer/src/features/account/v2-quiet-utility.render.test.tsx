// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../session';
import { Account } from './Account';
import { ApiKeyCreate, ShownOnce } from './ApiKeyCreate';
import { Security } from './Security';
import { Verification } from './Verification';

const accountApi = {
  canWrite: () => true,
  call: async (record: { path: string }) => {
    switch (record.path) {
      case 'factorStatus':
        return {
          ok: true,
          data: {
            passkeys: { count: 2 },
            authenticator: { on: true },
            recoveryCodesLeft: 8,
            secondStepRequired: { floor: ['money_out'] },
          },
        };
      case 'profile.antiPhishing.get':
        return { ok: true, data: { code: 'JADE-42' } };
      case 'auth.selfFreeze.status':
        return { ok: true, data: { frozen: false, since: null } };
      case 'account.compromised.mine':
        return { ok: true, data: { case: null } };
      case 'securityLock.read':
        return { ok: true, data: { locked: false, unlockEndsAt: null, delaySeconds: 86400 } };
      case 'signinMethods':
        return { ok: true, data: { password: true, phone: null, wallets: [], providers: [] } };
      case 'listPasskeys':
        return { ok: true, data: { passkeys: [{ id: 'pk-1', label: 'Laptop', createdAt: '2026-12-01T00:00:00Z' }] } };
      case 'totpManage.status':
        return { ok: true, data: { enabled: true, enrolledAt: '2026-12-01T00:00:00Z', recoveryCodesLeft: 8 } };
      case 'listSessions':
        return { ok: true, data: { sessions: [] } };
      case 'trustedDevices.list':
        return { ok: true, data: { devices: [] } };
      case 'recoveryKeys.list':
        return { ok: true, data: { ready: false, activeKeys: 0, heir: null, threshold: null } };
      case 'sessionSettings':
        return { ok: true, data: { appliedIdleSeconds: null, range: { minSeconds: 900, maxSeconds: 86400 } } };
      case 'securityLog':
        return { ok: true, data: { events: [], passwordChangedAt: null } };
      case 'staffAccess.mine':
        return { ok: true, data: { rows: [] } };
      case 'accountStatus.mine':
        return {
          ok: true,
          data: {
            state: 'active',
            canStill: ['sign_in', 'trade'],
            cannot: [],
            restrictions: [],
          },
        };
      case 'accountAppeal.mine':
        return { ok: true, data: { windowDays: 30, appeals: [] } };
      case 'rank.get':
        return { ok: true, data: { userId: 'u-1', rank: 2, xp: 1200, seasonXp: 400, nextRankAt: 2000, updatedAt: '2026-12-01T00:00:00Z' } };
      case 'rank.perks':
        return { ok: true, data: { feeDiscountBps: 500 } };
      case 'membership.offer':
        return { ok: true, data: { offered: false, tiers: [] } };
      case 'subAccounts.list':
        return { ok: true, data: [] };
      case 'kyc.status':
        return { ok: true, data: { userId: 'u-1', tier: 'none', records: [] } };
      case 'kyc.tradingChecks.read':
        return { ok: true, data: { state: 'not_run', country: null, listSet: false } };
      case 'kyc.profile.read':
        return { ok: true, data: { draft: null, unreadableDraft: false, uploadCaps: null, documentCheck: 'not_connected' } };
      case 'kyc.capabilities':
        return { ok: true, data: { capabilities: [] } };
      case 'kyc.levels':
        return { ok: true, data: { levels: [] } };
      case 'kyc.attempts':
        return { ok: true, data: { locked: false, attemptsLeft: 3, retryAfterSeconds: null } };
      case 'developerKeys.list':
        return { ok: true, data: { keys: [], cap: { live: 0, limit: 10 } } };
      case 'developerKeys.scopes':
        return {
          ok: true,
          data: {
            scopes: [
              { scope: 'trade:read', access: 'read', onKey: true, blockedBy: null },
              { scope: 'trade:withdraw', access: 'write', onKey: false, blockedBy: 'interactive_only' },
            ],
          },
        };
      default:
        return { ok: false, reason: 'unreachable', message: 'stub' };
    }
  },
  rest: async () => ({ ok: false, reason: 'unreachable', message: 'stub' }),
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T10:00:00Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('V2 Archetype 5 Account, Security, Verification & API keys (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: /uc/safe losing its three bare crimson emergency orbs or radial protection gauge, or regressing back onto SettingsTemplate.
  it('renders /uc/safe off SettingsTemplate while keeping bare crimson emergency orbs and radial protection gauge (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ userId: 'u-1', session: { accessToken: 'tok' }, api: accountApi }}>
          <Security />
        </TestSessionProvider>,
      );
    });
    await act(async () => undefined);
    const scope = host.querySelector('[data-system="app"]');
    expect(scope).not.toBeNull();
    expect(host.querySelector('.lt-grid-settings')).toBeNull();
    const dangerOrbs = scope?.querySelectorAll('.app-act--danger') ?? [];
    expect(dangerOrbs.length).toBe(3);
    const gauge = scope?.querySelector('[data-testid="security-protection-gauge"]');
    expect(gauge).not.toBeNull();
    expect(gauge?.querySelector('svg circle')).not.toBeNull();
    expect(gauge?.textContent).toContain('5/5');
  });

  // Catches: /verification re-introducing legacy lt-* classes or FlowTemplate wrappers into its APP kit layout.
  it('keeps /verification and its child sheets off FlowTemplate and @intafaced/ui/lit (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ userId: 'u-1', session: { accessToken: 'tok' }, api: accountApi }}>
          <Verification />
        </TestSessionProvider>,
      );
    });
    await act(async () => undefined);
    const scope = host.querySelector('[data-system="app"]');
    expect(scope).not.toBeNull();
    expect(host.querySelector('[class*="lt-"]')).toBeNull();
  });

  // Catches: /uc/account dumping EligibilityStatement inline on initial render or dropping APP Hairline List panels on AccountStatus, RankPerks, or Membership.
  it('unifies /uc/account onto V2 APP Hairline List panels and keeps EligibilityStatement behind a sheet (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ userId: 'u-1', session: { accessToken: 'tok' }, api: accountApi }}>
          <Account />
        </TestSessionProvider>,
      );
    });
    await act(async () => undefined);
    const scope = host.querySelector('[data-system="app"]');
    expect(scope).not.toBeNull();
    expect(scope?.querySelector('#account-status')?.classList.contains('app-panel')).toBe(true);
    expect(scope?.querySelector('#membership')?.classList.contains('app-panel')).toBe(true);
    expect(scope?.querySelector('[data-testid="rank-perks"] .app-panel')).not.toBeNull();
    expect(scope?.querySelector('[data-testid="eligibility"]')).toBeNull();
    expect(scope?.querySelector('.lt-stack, .lt-rows, .lt-title-row, .lt-sr')).toBeNull();
  });

  // Catches: /uc/safe/api-keys/new regressing back onto FlowTemplate instead of V2 APP panels and fields.
  it('renders /uc/safe/api-keys/new off FlowTemplate and @intafaced/ui/lit on V2 APP panels (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ userId: 'u-1', session: { accessToken: 'tok' }, api: accountApi }}>
          <ApiKeyCreate />
        </TestSessionProvider>,
      );
    });
    await act(async () => undefined);
    expect(host.querySelector('[data-system="app"]')).not.toBeNull();
    expect(host.querySelector('.lt-stack, .lt-toolbar')).toBeNull();
    const named = [...host.querySelectorAll('h1, h2')].filter(
      (heading) => heading.textContent === 'Create an API key' && !heading.closest('.app-only-p'),
    );
    expect(named).toHaveLength(1);
    expect(host.querySelector('[data-testid="api-keys__blocked"]')?.textContent).toContain(
      'Trading: withdraw — Only while you are signed in on a device, never by a key.',
    );
  });

  // Catches: the shown-once key's testid moving onto the <code> itself, where the journeys' getByTestId('api-keys__key').locator('code') finds nothing.
  it('keeps the shown-once key and signing secret as <code> inside their testid wrappers', async () => {
    const made = {
      key: 'TEST-KEY-ONE',
      signingSecret: 'TEST-SIGNING-ONE',
      replayed: false,
      record: {
        id: '00000000-0000-4000-8000-000000000001',
        name: 'Bot',
        prefix: 'TEST-K',
        mode: 'sandbox' as const,
        scopes: [],
        ipAllowlist: [],
        requireSignature: true,
        createdAt: '2026-12-01T00:00:00.000Z',
        expiresAt: null,
        lastUsedAt: null,
        revoked: false,
        revokedAt: null,
        revokedBy: null,
        revokeReason: null,
        accountId: null,
        kind: 'personal' as const,
      },
    };
    await act(async () => root.render(<ShownOnce made={made} onDone={() => undefined} />));
    expect(host.querySelector('[data-testid="api-keys__key"] code')?.textContent).toBe('TEST-KEY-ONE');
    expect(host.querySelector('[data-testid="api-keys__signing-secret"] code')?.textContent).toBe('TEST-SIGNING-ONE');
  });
});
