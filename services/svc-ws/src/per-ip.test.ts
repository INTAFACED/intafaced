import { expect, it } from 'vitest';
import { PerIpGuard } from './per-ip.js';

// Catches: one address opening any number of live streams, or a banned one coming straight back; only a browser walk reached this check.
it('one address holds no more streams than the published number, and is shut out for the published time after pushing on', () => {
  let now = 1_000_000;
  const guard = new PerIpGuard({ maxConnections: 2, stormsBeforeBan: 2, banSeconds: 60 }, () => now);
  const [first, second] = [guard.admit('203.0.113.7'), guard.admit('203.0.113.7')];
  expect([first.ok, second.ok]).toEqual([true, true]);
  expect(guard.admit('203.0.113.7')).toEqual({ ok: false, code: 'ws.per_ip_cap' });
  expect(guard.admit('198.51.100.9').ok).toBe(true);
  expect(guard.admit('203.0.113.7')).toEqual({ ok: false, code: 'ws.per_ip_cap' });

  for (const held of [first, second]) if (held.ok) held.release();
  expect(guard.admit('203.0.113.7')).toEqual({ ok: false, code: 'ws.ip_banned' });
  now += 60_000;
  expect(guard.admit('203.0.113.7').ok).toBe(true);
});
