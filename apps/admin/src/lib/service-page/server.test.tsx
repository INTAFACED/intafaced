import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ServicePage } from '@/components/service-page';
import { loadServicePage } from './server';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

const ctx = {
  session: {
    userId: '11111111-1111-4111-8111-111111111111',
    accessToken: 'founder-access-token',
    refreshToken: 'r',
    expiresAt: '2030-01-01T00:00:00.000Z',
    issuedAt: '2026-01-01T00:00:00.000Z',
    csrf: 'c'.repeat(43),
  },
  config: { origin: 'https://admin.example', edgeUrl: 'http://edge:4000', key: Buffer.alloc(32, 1) },
};
const ok = (data: unknown) => Response.json({ result: { data } });

const NOW = new Date('2026-10-24T10:00:00.000Z');
const record = (over: Record<string, unknown> = {}) => ({
  module: 'ledger',
  ownerTeam: 'Core platform',
  dependencies: ['identity', 'edge'],
  runbook: 'docs/runbooks/INCIDENT-MONEY-PATH-RUNBOOK.md',
  revision: 3,
  updatedBy: ctx.session.userId,
  updatedAt: '2026-10-24T09:00:00.000Z',
  ...over,
});

/** One alert rule as svc-ops answers it (the record's whole answer, which the call now checks). */
const alertRule = (name: string, id = '11111111-1111-4111-8111-111111111112') => ({
  id,
  name,
  folder: 'core',
  group: 'ledger',
  signal: 'ledger.posting_lag_seconds',
  condition: { operator: 'gt', threshold: '30' },
  intervalSeconds: 60,
  pendingSeconds: 0,
  labels: { module: 'ledger' },
  annotations: {},
  noData: 'alerting',
  execError: 'alerting',
  paused: false,
  version: 1,
  createdAt: '2026-10-24T08:00:00.000Z',
  updatedAt: '2026-10-24T08:00:00.000Z',
  retiredAt: null,
});
const alertState = (state: 'normal' | 'pending' | 'firing') => ({
  instance: 'ledger',
  state,
  health: 'ok',
  epoch: 1,
  pendingSince: null,
  firingSince: state === 'firing' ? '2026-10-24T09:55:00.000Z' : null,
  lastEvaluatedAt: '2026-10-24T09:59:00.000Z',
  lastValue: '45',
  lastCode: null,
  kept: false,
});

function route(answers: Record<string, () => Response | Promise<Response>>) {
  const fn = vi.fn(async (url: string) => {
    const procedure = new URL(url).pathname.split('/trpc/')[1] ?? '';
    const answer = answers[procedure];
    if (!answer) throw new Error(`unexpected call ${procedure}`);
    return answer();
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe('service page', () => {
  it('shows the owner, dependencies, runbook and alerts; panels with no source name their blocker', async () => {
    const fn = route({
      'services.get': () => ok({ record: record(), asOf: NOW.toISOString() }),
      'alertRules.states': () =>
        ok({
          items: [
            { rule: alertRule('Ledger posting lag'), status: alertState('firing') },
            { rule: alertRule('Ledger reconcile', '22222222-2222-4222-8222-222222222222'), status: null },
          ],
          nextCursor: null,
        }),
    });
    const view = await loadServicePage(ctx, 'ledger', NOW);
    // The alerts are those labelled with this module, a bounded page.
    const alertsUrl = new URL(fn.mock.calls.find(([u]) => u.includes('alertRules.states'))![0]);
    expect(JSON.parse(alertsUrl.searchParams.get('input')!)).toEqual({ label: { key: 'module', value: 'ledger' }, limit: 50 });
    const html = renderToStaticMarkup(<ServicePage view={view} />);
    expect(html).toContain('data-testid="service-owner-team">Core platform<');
    expect(html).toContain('href="/health/identity"');
    expect(html).toContain('docs/runbooks/INCIDENT-MONEY-PATH-RUNBOOK.md');
    expect(html).toContain('Ledger posting lag');
    expect(html).toContain('not evaluated yet');
    for (const id of ['on-call', 'incidents', 'objectives', 'dashboards'])
      expect(html).toMatch(new RegExp(`data-testid="service-${id}" data-state="unwired"`));
    expect(html).toContain('ops.health_source_unwired');
    // Escalate and declare show, disabled, with the reason.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Escalate<\/button>/);
    expect(html).toContain('Needs the incident desk');
  });
});
