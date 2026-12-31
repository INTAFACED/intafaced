import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { formatAmount, parseAmount as a } from '@intafaced/ledger-client/money';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { labWants, type LabQuestion } from './lab-wants.js';
import { signalWorld, type SignalWorld } from './signal-runs.testkit.js';
import type { RunKey, Target } from './signal-store.js';

const MINUTE = 60_000;
const STRATEGY = { coin: 'BTC', interval: '1m', says: 'TEST: only the lab reads this' };
const T = (minute: number) => new Date(Date.parse('2026-12-30T12:00:00.000Z') + minute * MINUTE);

describe('a run that asks the lab after each closed candle', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  /** A lab that wants what a test sets, and everything it was asked. */
  const world = () => {
    const seen: LabQuestion[] = [];
    const lab: { says: Target | (() => Promise<Target>) } = { says: 'flat' };
    const w = signalWorld(db.sql, {
      asks: async (question) => {
        seen.push(question);
        return typeof lab.says === 'function' ? lab.says() : lab.says;
      },
    });
    worlds.push(w);
    const start = async (signal: object = {}) => {
      const run = await w.start({ signal });
      await w.first.store.keepStrategy(run, STRATEGY);
      return run;
    };
    const heard = async (run: RunKey, candle: Date) =>
      vi.waitFor(async () => {
        expect((await w.first.store.latestSignal(run))?.candle).toEqual(candle);
      });
    /** The next candle closes, the lab is asked about it, and what it says is done. */
    const candle = async (run: RunKey, says: Target) => {
      lab.says = says;
      w.wait(MINUTE);
      await w.first.runs.tick();
      await heard(run, new Date(Math.floor(w.now().getTime() / MINUTE) * MINUTE));
      await w.first.runs.tick();
    };
    return { w, seen, lab, start, heard, candle };
  };

  // Catches: a candle nobody asked about or that is asked twice, a price or a side that isn't the real one, and a trade it never wanted.
  it('asks once for each closed candle with what is really held, and trades what it hears', async () => {
    const { w, seen, start, candle } = world();
    const run = await start();
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect(seen).toEqual([]);
    await candle(run, 'flat');
    await candle(run, 'long');
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{ side: 'sell' }] });
    await candle(run, 'long');
    await candle(run, 'short');
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'short' }], stops: [{ side: 'buy' }] });
    await candle(run, 'flat');
    const end = await w.look(run.subAccount);
    expect(end).toMatchObject({ positions: [], stops: [], fills: { length: 4 } });
    expect(formatAmount(end.equity)).toBe(formatAmount(await w.fromTheTrades(run.subAccount, a('1000'))));
    const [paidLong, , paidShort] = end.fills.map((one) => one.price);
    const common = { strategy: STRATEGY, since: T(0) };
    const flat = { at: T(1), is: 'flat' };
    const long = { at: T(3), is: 'long' };
    expect(seen).toEqual([
      { ...common, until: T(1), held: null, before: [] },
      { ...common, until: T(2), held: null, before: [flat] },
      { ...common, until: T(3), held: { side: 'long', price: paidLong }, before: [flat] },
      { ...common, until: T(4), held: { side: 'long', price: paidLong }, before: [flat, long] },
      { ...common, until: T(5), held: { side: 'short', price: paidShort }, before: [flat, long] },
    ]);
    expect((await w.first.store.signals(run, 5)).map((one) => one.outcome)).toEqual(['closed', 'opened', 'held', 'opened', 'flat']);
  });

  // Catches: a position that is opened again right after its stop, because the answer from before the stop still said "long".
  it('opens nothing again when a stop is hit after the lab was asked', async () => {
    const { w, seen, lab, start, heard, candle } = world();
    const run = await start();
    await candle(run, 'long');
    let answers: (target: Target) => void = () => undefined;
    lab.says = () => new Promise((resolve) => (answers = resolve));
    w.wait(MINUTE);
    await w.first.runs.tick();
    w.price(59_000);
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [] });
    answers('long');
    await heard(run, T(2));
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect(w.orders('place_orders')).toEqual({ left: 1, different: 1 });
    await candle(run, 'flat');
    expect(seen.at(-1)).toMatchObject({ held: null, before: [{ is: 'flat' }, { is: 'long' }] });
  });

  // Catches: limits that nobody looks at while the lab thinks, a second question on top of the first, and an entry long after its candle.
  it('goes on watching while the lab is slow, and an answer that comes too late opens nothing', async () => {
    const { w, seen, lab, start, heard } = world();
    const run = await start();
    let answers: (target: Target) => void = () => undefined;
    lab.says = () => new Promise((resolve) => (answers = resolve));
    w.wait(MINUTE);
    for (let look = 0; look < 4; look += 1) {
      await w.first.runs.tick();
      w.wait(4_000);
    }
    expect(seen).toHaveLength(1);
    answers('long');
    await heard(run, T(1));
    await w.first.runs.tick();
    expect(w.orders('place_orders').left).toBe(0);
    expect((await w.first.store.latestSignal(run))?.outcome).toBe('not opened: too long after the signal');
  });

  // Catches: a position whose strategy nobody can ask, and that stays open for ever.
  it('says once that the lab is silent, asks again, and closes and ends when it stays silent', async () => {
    const { w, seen, lab, start, candle } = world();
    const run = await start();
    await candle(run, 'long');
    lab.says = () => Promise.reject(new Error('TEST: nobody is there'));
    w.wait(MINUTE);
    for (let look = 0; look < 3; look += 1) {
      await w.first.runs.tick();
      w.wait(4_000);
    }
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect((await w.said(run)).filter((one) => one.startsWith('waits'))).toHaveLength(1);
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{ side: 'sell' }] });
    for (let look = 0; look < 17; look += 1) {
      w.wait(MINUTE);
      await w.first.runs.tick();
    }
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [] });
    expect(await w.state(run)).toEqual({ state: 'stopped', endReason: 'strategy_failed' });
  });

  // Catches: an exit that is forgotten because the next candle closed before the exchange took it.
  it('carries an exit out before it asks about the next candle', async () => {
    const { w, seen, lab, start, candle, heard } = world();
    const run = await start();
    await candle(run, 'long');
    const asked = seen.length;
    w.wire.submit = async () => ({ definite: false, reason: 'timeout' });
    lab.says = 'flat';
    w.wait(MINUTE);
    await w.first.runs.tick();
    await heard(run, T(2));
    await w.first.runs.tick();
    lab.says = 'long';
    w.wait(MINUTE);
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect(seen).toHaveLength(asked + 1);
    w.wire.submit = null;
    // It was signed for one minute, and what never arrived is only taken for lost another minute later. Its stop stands all the while.
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{ side: 'sell' }] });
    for (let look = 0; look < 16; look += 1) {
      w.wait(4_000);
      await w.first.runs.tick();
      if ((await w.look(run.subAccount)).positions.length === 0) break;
    }
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [], fills: { length: 2 } });
  });

  // Catches: two processes that hear different things about one candle, and each do what they heard.
  it('takes the first word about a candle when two processes ask', async () => {
    const { w, lab, start, heard } = world();
    const second = w.process();
    const run = await start();
    const words: Target[] = ['long', 'short'];
    lab.says = async () => words.shift() ?? 'flat';
    w.wait(MINUTE);
    await Promise.all([w.first.runs.tick(), second.runs.tick()]);
    await heard(run, T(1));
    for (let look = 0; look < 3; look += 1) await Promise.all([w.first.runs.tick(), second.runs.tick()]);
    expect(w.orders('place_orders')).toEqual({ left: 1, different: 1 });
    expect((await w.look(run.subAccount)).positions).toHaveLength(1);
  });

  // Catches: a run on alerts from outside, or one whose strategy nobody tested, that the lab is asked about.
  it('asks nothing for alerts, and nothing without a tested strategy', async () => {
    const { w, seen, start } = world();
    await start({ source: 'alert' });
    await w.start();
    w.wait(MINUTE);
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect(seen).toEqual([]);
    expect(w.orders('place_orders').left).toBe(0);
  });
});

describe('the question to the lab', () => {
  const question: LabQuestion = {
    strategy: STRATEGY,
    until: T(3),
    since: T(0),
    held: { side: 'long', price: a('60005.5') },
    before: [{ at: T(1), is: 'flat' }],
  };
  const lab = async (status: number, body: string) => {
    const got: { path?: string; body?: unknown } = {};
    const server = http.createServer(async (req, res) => {
      let text = '';
      for await (const part of req) text += String(part);
      Object.assign(got, { path: `${req.method} ${req.url}`, body: JSON.parse(text) });
      res.writeHead(status, { 'content-type': 'application/json' }).end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const ask = labWants(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    if (!ask) throw new Error('no lab');
    const said = await ask(question).then(
      (want) => want,
      (error: unknown) => String(error),
    );
    server.close();
    return { got, said };
  };

  // Catches: amounts that lose digits on the way, and an answer about another candle that is taken for this one.
  it('goes out in exact figures, and only an answer about the same close counts', async () => {
    const until = T(3).getTime();
    const { got, said } = await lab(200, JSON.stringify({ until, want: 'short', why: 'signal', both: false }));
    expect(said).toBe('short');
    expect(got).toEqual({
      path: 'POST /internal/wants',
      body: {
        strategy: STRATEGY,
        until,
        since: T(0).getTime(),
        held: { side: 'long', price: '60005.5' },
        before: [{ at: T(1).getTime(), is: 'flat' }],
      },
    });
    expect((await lab(200, JSON.stringify({ until: until - MINUTE, want: 'long' }))).said).toContain('something else');
    expect((await lab(200, JSON.stringify({ until, want: 'up' }))).said).toContain('something else');
    expect((await lab(200, 'not json')).said).toContain('something else');
    expect((await lab(500, JSON.stringify({ until, want: 'long' }))).said).toContain('can’t say');
    expect(labWants(' ')).toBeNull();
  });
});
