import { describe, expect, it } from 'vitest';
import { bootNotify } from './testing/boot.js';

describe('venue incident occupancy on /health and /ready', () => {
  it('both probes refuse an all-clear and ask nothing outside this service', async () => {
    const seen: string[] = [];
    const booted = await bootNotify(
      { NOTIFY_INCIDENT_ALL_CLEAR: 'true' },
      {
        fetch: async (input, init) => {
          seen.push(`${init?.method ?? 'GET'} ${String(input)}`);
          return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
        },
      },
    );
    try {
      for (const url of ['/health', '/ready']) {
        const body = (await booted.app.inject({ method: 'GET', url })).json();
        expect(body.venueIncident).toMatchObject({ allFine: false, code: 'notify.incident_all_clear_refused' });
      }
      expect(seen).toEqual([]);
    } finally {
      await booted.close();
    }
  });
});
