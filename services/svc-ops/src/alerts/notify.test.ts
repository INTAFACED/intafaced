import { describe, expect, it } from 'vitest';
import { OPS_IDEMPOTENCY_CONFLICT } from '../codes.js';
import { VENDOR_EMAIL } from '@intafaced/contracts';
import { createMemoryNotify } from './notify-store.js';

const labels = { team: 'ops', env: 'test' };

describe('alert desk idempotency (review fixes)', () => {
  const at = '2026-10-23T00:00:00.000Z';
  const who = { actor: 'operator-1', reason: 'review fix', at };

  it('replays a grouped send under its key after a silence starts, and refuses that key for another rule and labels', async () => {
    const store = createMemoryNotify();
    await store.saveContact({
      id: 'desk',
      name: 'Desk',
      integrations: [{ id: 'mail', kind: 'email', address: 'ops@example.test' }],
      key: 'contact-key-02',
      ...who,
    });
    await store.saveRoute({
      defaultContactId: 'desk',
      groupBy: ['team'],
      groupWaitSeconds: 30,
      groupIntervalSeconds: 60,
      repeatSeconds: 120,
      flapSeconds: 15,
      active: { days: [23], months: [10], years: [2026], start: '00:00', end: '23:59', location: 'UTC' },
      mute: { days: [1], months: [1], years: [2026], start: '00:00', end: '01:00', location: 'UTC' },
      policies: [],
      key: 'route-key-0002',
      ...who,
    });
    const input = { ruleId: 'rule-1', labels, key: 'group-key-0002', ...who };
    const first = await store.groupingSend(input);
    expect(first).toMatchObject({ code: VENDOR_EMAIL, suppressed: null });
    await store.createSilence({
      id: 'quiet',
      matchers: [{ label: 'team', op: 'eq', value: 'ops' }],
      endsAt: '2026-10-24T00:00:00.000Z',
      key: 'silence-key-02',
      ...who,
    });
    expect(await store.groupingSend(input)).toEqual(first);
    const reused = await store.groupingSend({ ...input, ruleId: 'rule-2', labels: { team: 'payments' } }).then(
      (receipt) => ({ receipt }),
      (error: unknown) => ({ error }),
    );
    expect(reused).toMatchObject({ error: { code: OPS_IDEMPOTENCY_CONFLICT } });
    expect(await store.groupingSend(input)).toEqual(first);
    // The same labels in another key order are the same change and replay.
    const reordered = await store.groupingSend({ ...input, labels: { env: 'test', team: 'ops' } }).then(
      (receipt) => ({ receipt }),
      (error: unknown) => ({ error }),
    );
    expect(reordered).toEqual({ receipt: first });
  });
});
