import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { StatusView } from './StatusPage';
import { statusFeedSchema, type StatusFeed } from '../../shared/notify-reads';

const feed = (over: Partial<StatusFeed> = {}): StatusFeed =>
  statusFeedSchema.parse({
    asOf: '2026-10-17T12:00:00.000Z',
    components: [
      { component: 'api', state: 'unknown', basis: 'no_measurement', since: null },
      { component: 'webhooks', state: 'degraded', basis: 'incident', since: '2026-10-17T10:00:00.000Z' },
      { component: 'console', state: 'unknown', basis: 'no_measurement', since: null },
    ],
    incidents: [],
    maintenance: [],
    history: { basis: 'incident_notices_only', days: [] },
    ...over,
  });

describe('status page', () => {
  it('reads a component nobody measures as not measured, never as operational, and says why', () => {
    const html = renderToString(<StatusView feed={feed()} />);
    expect(html).toContain('Not measured');
    expect(html).toContain('Nothing in this build checks this component');
    expect(html).not.toMatch(/operational/i);
    expect(html).toContain('Degraded');
    expect(html).toContain('No incident has been published.');
    expect(html).toContain('not an uptime figure');
    expect(html).not.toMatch(/%/);
  });
});
