import { alertEvaluationOutput } from '@intafaced/contracts/notify-call-schemas';
import { NOTIFY_ALERTS } from '@intafaced/contracts/notify-notify-procedures';
import { describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { BOOT_EDGE_SECRET, bootNotify, type BootedNotify } from '../testing/boot.js';
import { ALERT_SWEEP_INTERVAL_MS } from './service.js';
import { type MarkSource } from './types.js';

const USER = '11111111-1111-4111-8111-111111111111';

type ReadyAlerts = { markSource: string; unpublishedKinds: string[]; unpublishedCode: string; sweep: { lastAt: string | null } };

async function readyAlerts(booted: BootedNotify): Promise<ReadyAlerts> {
  return (await booted.app.inject({ method: 'GET', url: '/ready' })).json().alerts as ReadyAlerts;
}

async function sweepInterval(booted: BootedNotify) {
  for (const started of booted.intervals.filter((i) => i.delayMs === ALERT_SWEEP_INTERVAL_MS)) {
    const before = (await readyAlerts(booted)).sweep.lastAt;
    vi.setSystemTime(new Date('2099-01-01T00:00:00.000Z'));
    try {
      started.tick();
      await vi.waitFor(async () => expect((await readyAlerts(booted)).sweep.lastAt).not.toBe(before), { timeout: 500 });
      return started;
    } catch {
    } finally {
      vi.useRealTimers();
    }
  }
  return null;
}

describe('the alert evaluation driver is reachable from the entrypoint', () => {
  it('index.ts drives the mounted sweep driver on an interval', async () => {
    const booted = await bootNotify();
    try {
      expect(await sweepInterval(booted)).not.toBeNull();
    } finally {
      await booted.close();
    }
  });

  it('index.ts runs a boot sweep pass before waiting on the interval', async () => {
    const booted = await bootNotify();
    try {
      expect((await readyAlerts(booted)).sweep.lastAt).not.toBeNull();
    } finally {
      await booted.close();
    }
  });

  it('index.ts clears the sweep on shutdown, so a restart does not stack drivers', async () => {
    const booted = await bootNotify();
    const sweep = await sweepInterval(booted);
    expect(sweep).not.toBeNull();
    expect(sweep?.cleared).toBe(false);
    await booted.close();
    expect(booted.exits).toEqual([0]);
    expect(sweep?.cleared).toBe(true);
  });

  it('the router discloses evaluation status with the watchlist, not behind its own procedure', async () => {
    expect(NOTIFY_ALERTS.output.shape.evaluation).toBe(alertEvaluationOutput);
    const booted = await bootNotify();
    try {
      const raw = encodePrincipal({
        sub: USER,
        userId: USER,
        sid: '22222222-2222-4222-8222-222222222222',
        scopes: ['notify:read'],
        tier: 'none',
        mfa: false,
        expiresAt: new Date('2099-01-01T00:00:00Z'),
      } as Principal);
      const res = await booted.app.inject({
        method: 'GET',
        url: `${booted.trpc.prefix}/notify.alerts?input=${encodeURIComponent(JSON.stringify({ limit: 20 }))}`,
        headers: {
          'x-intafaced-principal': raw,
          'x-intafaced-principal-sig': signPrincipalHeader(raw, BOOT_EDGE_SECRET, 'DE'),
          'x-intafaced-region': 'DE',
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().result.data).toEqual({
        items: [],
        evaluation: { markSource: 'dark', canFire: false, code: 'alert.price_unavailable' },
      });
    } finally {
      await booted.close();
    }
  });

  it('live is only claimed by the trade HTTP factory when TRADE_URL is set — never hardcoded in the entrypoint', async () => {
    const dark = await bootNotify({ TRADE_URL: undefined, NOTIFY_MARKETS_LIST_LIMIT: '7' });
    try {
      expect((await readyAlerts(dark)).markSource).toBe('dark');
      expect((dark.alertServiceArgs[1] as MarkSource).kind).toBe('dark');
      await expect((dark.alertServiceArgs[1] as MarkSource).quote('BTC-USD')).resolves.toMatchObject({ kind: 'unavailable' });
    } finally {
      await dark.close();
    }
    const seen: string[] = [];
    const live = await bootNotify(
      { TRADE_URL: 'http://trade.test:4004', NOTIFY_MARKETS_LIST_LIMIT: '7' },
      {
        fetch: async (input) => {
          seen.push(String(input));
          return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
        },
      },
    );
    try {
      expect((await readyAlerts(live)).markSource).toBe('live');
      const marks = live.alertServiceArgs[1] as MarkSource;
      expect(marks.kind).toBe('live');
      await marks.quote('BTC-USD');
      expect(seen).toContain('http://trade.test:4004/api/v1/markets?limit=7');
      expect(seen.some((url) => /limit=50\b/.test(url))).toBe(false);
    } finally {
      await live.close();
    }
  });

  it('whale mark is a separate port — live only from the factory when allow-list + TRADE_URL are set', async () => {
    const cases: Array<[Record<string, string | undefined>, 'dark' | 'live']> = [
      [{ TRADE_URL: undefined, NOTIFY_WHALE_FLOW_ALLOWLIST: 'BTC-USD' }, 'dark'],
      [{ TRADE_URL: 'http://trade.test:4004', NOTIFY_WHALE_FLOW_ALLOWLIST: undefined, NOTIFY_MARKETS_LIST_LIMIT: '7' }, 'dark'],
      [{ TRADE_URL: 'http://trade.test:4004', NOTIFY_WHALE_FLOW_ALLOWLIST: 'BTC-USD', NOTIFY_MARKETS_LIST_LIMIT: '7' }, 'live'],
    ];
    for (const [vars, kind] of cases) {
      const booted = await bootNotify(vars);
      try {
        const whale = booted.alertServiceArgs[3] as MarkSource;
        expect(whale, JSON.stringify(vars)).not.toBe(booted.alertServiceArgs[1]);
        expect(whale.kind, JSON.stringify(vars)).toBe(kind);
      } finally {
        await booted.close();
      }
    }
  });
});
