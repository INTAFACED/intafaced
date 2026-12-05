import Fastify from 'fastify';
import { retainRawBody, serviceAuthHeadersForBody } from '@intafaced/contracts';
import { describe, expect, it, vi } from 'vitest';
import { BOT_PASS_PATH, type BotPass, registerBotPassDoor, serialPasses } from './bot-pass-door.js';

const SECRET = 'bot-pass-door-route-secret-32-chars';

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

describe('serialPasses', () => {
  it('a tick skips while a pass runs, as the job host always has', async () => {
    const first = gate();
    let runs = 0;
    const passes = serialPasses(async () => {
      runs++;
      await first.opened;
      return runs;
    });
    const ticking = passes.tick();
    await passes.tick();
    expect(runs).toBe(1);
    first.open();
    await ticking;
    await passes.tick();
    expect(runs).toBe(2);
  });

  it("the door's pass waits out the running one and then runs a whole pass of its own", async () => {
    const first = gate();
    const order: string[] = [];
    let runs = 0;
    const passes = serialPasses(async () => {
      const n = ++runs;
      order.push(`start ${n}`);
      if (n === 1) await first.opened;
      order.push(`end ${n}`);
      return n;
    });
    const ticking = passes.tick();
    const passing = passes.pass();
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
    const passes = serialPasses(async () => {
      const mine = runs++ === 0 ? one : two;
      inFlight++;
      most = Math.max(most, inFlight);
      await mine.opened;
      inFlight--;
      return 'done';
    });
    const both = Promise.all([passes.pass(), passes.pass()]);
    await Promise.resolve();
    expect(runs).toBe(1);
    one.open();
    await vi.waitFor(() => expect(runs).toBe(2));
    two.open();
    expect(await both).toEqual(['done', 'done']);
    expect(most).toBe(1);
  });

  it('a failed tick rejects, so the job host logs it, and the next pass still runs', async () => {
    let runs = 0;
    const passes = serialPasses(async () => {
      if (++runs === 1) throw new Error('tick failed');
      return 'ok';
    });
    await expect(passes.tick()).rejects.toThrow('tick failed');
    expect(await passes.pass()).toBe('ok');
  });
});

const DONE: BotPass = { grids: ['grid-1'], algos: [{ id: 'algo-1', result: { kind: 'idle', reason: 'paused_by_platform' } }] };

function app(opts: { jobsEnabled?: boolean; pass?: () => Promise<BotPass> } = {}) {
  let runs = 0;
  const instance = Fastify();
  retainRawBody(instance);
  registerBotPassDoor(instance, {
    secret: SECRET,
    jobsEnabled: opts.jobsEnabled ?? true,
    pass: async () => {
      runs++;
      return (opts.pass ?? (async () => DONE))();
    },
  });
  const call = (headers?: Record<string, string>, caller = 'local-test-stack') => {
    const payload = '{}';
    return instance.inject({
      method: 'POST',
      url: BOT_PASS_PATH,
      headers: { 'content-type': 'application/json', ...(headers ?? serviceAuthHeadersForBody(caller, SECRET, payload)) },
      payload,
    });
  };
  return { call, runs: () => runs };
}

describe('the bot pass door', () => {
  it("runs one pass for the stack's signed caller and answers what it did", async () => {
    const door = app();
    const answer = await door.call();
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toEqual({ ok: true, ...DONE });
    expect(door.runs()).toBe(1);
  });

  it('an unsigned call, or one from any other service, is refused and runs nothing', async () => {
    const door = app();
    expect((await door.call({})).statusCode).toBe(401);
    for (const caller of ['svc-edge', 'svc-ops', 'svc-trade']) {
      const answer = await door.call(undefined, caller);
      expect(answer.statusCode).toBe(403);
      expect(answer.json()).toMatchObject({ code: 'trade.bot_pass_forbidden' });
    }
    expect(door.runs()).toBe(0);
  });

  it('with the algo scheduler off it refuses by name and runs nothing', async () => {
    const door = app({ jobsEnabled: false });
    const answer = await door.call();
    expect(answer.statusCode).toBe(409);
    expect(answer.json()).toMatchObject({ code: 'trade.bot_jobs_off' });
    expect(door.runs()).toBe(0);
  });

  it('a pass that throws answers 500 by name', async () => {
    const door = app({ pass: async () => Promise.reject(new Error('store down')) });
    const answer = await door.call();
    expect(answer.statusCode).toBe(500);
    expect(answer.json()).toMatchObject({ code: 'trade.bot_pass_failed' });
  });
});
