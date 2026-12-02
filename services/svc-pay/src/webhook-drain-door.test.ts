import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import type { WebhookDrainResult } from './merchant-webhooks.js';
import { drainPasses, registerWebhookDrainDoor } from './webhook-drain-door.js';

const SECRET = 'webhook-drain-door-test-secret-0123456789abcdef';
const URL = '/internal/jobs/webhook-drain';
const DRAINED: WebhookDrainResult = { delivered: 1, failed: 0, unknown: 0, disabled: 0 };

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

async function mount(pass: () => Promise<WebhookDrainResult>) {
  const app = Fastify({ logger: false });
  registerWebhookDrainDoor(app, { internalSecret: SECRET, pass });
  await app.ready();
  return app;
}

function call(app: Awaited<ReturnType<typeof mount>>, service: string | null) {
  const raw = '{}';
  return app.inject({
    method: 'POST',
    url: URL,
    headers: { 'content-type': 'application/json', ...(service ? serviceAuthHeadersForBody(service, SECRET, raw) : {}) },
    payload: raw,
  });
}

describe('drainPasses', () => {
  it('a timer tick skips while a pass runs', async () => {
    const first = gate();
    let runs = 0;
    const drains = drainPasses(async () => {
      runs++;
      await first.opened;
      return runs;
    });
    const ticking = drains.tick(() => undefined);
    expect(await drains.tick(() => undefined)).toBeNull();
    expect(runs).toBe(1);
    first.open();
    expect(await ticking).toBe(1);
    expect(await drains.tick(() => undefined)).toBe(2);
  });

  it("the door's pass waits out the running one and then runs a whole pass of its own", async () => {
    const first = gate();
    const order: string[] = [];
    let runs = 0;
    const drains = drainPasses(async () => {
      const n = ++runs;
      order.push(`start ${n}`);
      if (n === 1) await first.opened;
      order.push(`end ${n}`);
      return n;
    });
    const ticking = drains.tick(() => undefined);
    const passing = drains.pass();
    await Promise.resolve();
    expect(order).toEqual(['start 1']);
    first.open();
    expect(await passing).toBe(2);
    await ticking;
    expect(order).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
  });

  it('two door calls at once run one pass each, never together', async () => {
    let inFlight = 0;
    let most = 0;
    const [one, two] = [gate(), gate()];
    let runs = 0;
    const drains = drainPasses(async () => {
      const mine = runs++ === 0 ? one : two;
      inFlight++;
      most = Math.max(most, inFlight);
      await mine.opened;
      inFlight--;
      return 'done';
    });
    const both = Promise.all([drains.pass(), drains.pass()]);
    await Promise.resolve();
    expect(runs).toBe(1);
    one.open();
    await vi.waitFor(() => expect(runs).toBe(2));
    two.open();
    expect(await both).toEqual(['done', 'done']);
    expect(most).toBe(1);
  });

  it("a failed tick goes to the timer's log, and the next pass still runs", async () => {
    let runs = 0;
    const drains = drainPasses(async () => {
      if (++runs === 1) throw new Error('db down');
      return 'ok';
    });
    const errors: unknown[] = [];
    expect(await drains.tick((err) => errors.push(err))).toBeNull();
    expect(errors).toHaveLength(1);
    expect(await drains.pass()).toBe('ok');
  });
});

describe('POST /internal/jobs/webhook-drain', () => {
  it('runs one pass for a signed service and answers what it did', async () => {
    const pass = vi.fn(async () => DRAINED);
    const app = await mount(pass);
    const res = await call(app, 'local-test-stack');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, ...DRAINED });
    expect(pass).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('answers the paused pass as it is: no retry policy, nothing sent', async () => {
    const paused: WebhookDrainResult = { delivered: 0, failed: 0, unknown: 0, disabled: 0, paused: 'pay.webhook_retry_policy_unset' };
    const app = await mount(async () => paused);
    const res = await call(app, 'local-test-stack');
    expect(res.json()).toEqual({ ok: true, ...paused });
    await app.close();
  });

  it('refuses an unsigned call and svc-edge, and runs nothing', async () => {
    const pass = vi.fn(async () => DRAINED);
    const app = await mount(pass);
    for (const service of [null, 'svc-edge']) {
      const res = await call(app, service);
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toBe('pay.unauthenticated');
    }
    expect(pass).not.toHaveBeenCalled();
    await app.close();
  });

  it('a pass that throws answers 500 pay.webhook_drain_failed', async () => {
    const app = await mount(async () => {
      throw new Error('db down');
    });
    const res = await call(app, 'local-test-stack');
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toBe('pay.webhook_drain_failed');
    await app.close();
  });
});
