import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The incidents room's refusal lines join "Could not read … from svc-ops:" with svc-ops' own sentence, which already ends
// in a full stop ('svc-ops did not answer.'). The joined line must end in one full stop, never two.

const unknown = { kind: 'unknown' as const, message: 'svc-ops did not answer.', code: null };

vi.mock('@/lib/founder-page', () => ({ requireFounderPage: async () => ({ accountId: 'TEST-founder' }) }));
vi.mock('@/lib/module-page-guard', () => ({ requireModulePage: () => undefined }));
// The declare form needs Next's router, which is not mounted here; it plays no part in the refusal lines.
vi.mock('@/components/incident-form', () => ({ IncidentForm: () => null }));
vi.mock('@/lib/incidents/server', () => ({
  loadIncidents: async () => ({ list: unknown, metrics: unknown }),
  loadIncident: async () => unknown,
}));

describe('incidents: a refusal line ends in one full stop', () => {
  it('the list and metrics refusals', async () => {
    const { default: IncidentsPage } = await import('./page');
    const html = renderToStaticMarkup(await IncidentsPage());
    expect(html).toContain('Could not read incidents from svc-ops: svc-ops did not answer.');
    expect(html).toContain('Could not read the incident metrics from svc-ops: svc-ops did not answer.');
    expect(html).not.toMatch(/\.\.(?!\.)/);
  });

  it('one incident’s refusal', async () => {
    const { default: IncidentPage } = await import('./[incidentId]/page');
    const html = renderToStaticMarkup(
      await IncidentPage({ params: Promise.resolve({ incidentId: '00000000-0000-4000-8000-000000000001' }) }),
    );
    expect(html).toContain('Could not read this incident from svc-ops: svc-ops did not answer.');
    expect(html).not.toMatch(/\.\.(?!\.)/);
  });
});
