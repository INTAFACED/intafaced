import Fastify from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { installTradeErrorHandler } from '../../error-handler.js';
import { ALERT_PATH, alertMessage, newAlertKey, registerAlertDoor } from './alerts.js';
import { signalWorld, type SignalWorld } from './signal-runs.testkit.js';

const PATH = ALERT_PATH.replace('/api/trade', '');

describe('alerts from outside', () => {
  let db: TestDatabase;
  const worlds: SignalWorld[] = [];
  const world = () => {
    const made = signalWorld(db.sql);
    worlds.push(made);
    return made;
  };
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterEach(() => {
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  const doorOf = (w: SignalWorld, isOn = true) => {
    const app = Fastify();
    installTradeErrorHandler(app);
    registerAlertDoor(app, isOn ? { runs: w.first.live, store: w.first.store, now: w.now } : null);
    const send = async (payload: string, type = 'application/json') => {
      const reply = await app.inject({ method: 'POST', url: PATH, headers: { 'content-type': type }, payload });
      const { took, want, code } = reply.json<{ took?: string; want?: string; code?: string }>();
      return { status: reply.statusCode, took, want, code, words: reply.body };
    };
    return { send };
  };
  /** As the sender fills it in: to the second. */
  const fired = (w: SignalWorld, ago = 0) => new Date(w.now().getTime() - ago).toISOString().replace(/\.\d+Z$/, 'Z');
  const listening = async (w: SignalWorld) => {
    const run = await w.start({ signal: { source: 'alert' } });
    const { key, sha256 } = newAlertKey();
    await w.first.store.setAlertKey(run, sha256, w.now());
    return { run, key };
  };

  // Catches: an alert sent again after an error on the way that trades a second time, whichever process hears it.
  it('opens one position for one alert, however often it comes, and closes it on the next', async () => {
    const w = world();
    const { run, key } = await listening(w);
    const { send } = doorOf(w);
    const long = alertMessage(key).replace('{{strategy.market_position}}', 'long').replace('{{timenow}}', fired(w));
    const all = await Promise.all(Array.from({ length: 5 }, () => send(long)));
    expect(all.filter((one) => one.took === 'new')).toHaveLength(1);
    expect(all.filter((one) => one.took === 'again')).toHaveLength(4);
    await Promise.all([w.first.runs.tick(), w.process().runs.tick()]);
    await send(long);
    await w.first.runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{}], fills: { length: 1 } });
    w.wait(20_000);
    expect(await send(JSON.stringify({ key, want: 'flat', at: fired(w) }))).toMatchObject({ status: 200, took: 'new', want: 'flat' });
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    // The first one once more, late and out of order: it is an old one.
    expect(await send(long)).toMatchObject({ took: 'again' });
    await w.first.runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [], fills: { length: 2 } });
  });

  // Catches: a way out that is lost because it fired in the same second as something else.
  it('keeps the way out of a second in which two alerts disagree', async () => {
    const w = world();
    const { run, key } = await listening(w);
    const { send } = doorOf(w);
    const at = fired(w);
    expect(await send(JSON.stringify({ key, want: 'long', at }))).toMatchObject({ took: 'new' });
    expect(await send(JSON.stringify({ key, want: 'short', at }))).toMatchObject({ status: 409, code: 'trade.alert_disagrees' });
    expect(await send(JSON.stringify({ key, want: 'flat', at }))).toMatchObject({ took: 'new' });
    expect(await send(JSON.stringify({ key, want: 'flat', at }))).toMatchObject({ took: 'again' });
    expect((await w.first.store.latestSignal(run))?.target).toBe('flat');
  });

  // Catches: a way out that was taken in and never carried out, because an entry with a later time overtook it on the way.
  it.each([
    { order: 'the entry traded before the way out came', between: true },
    { order: 'both came before anything traded', between: false },
  ])('gets out on every way out it took in: $order', async ({ between }) => {
    const w = world();
    const { run, key } = await listening(w);
    const { send } = doorOf(w);
    const say = (want: string, ago: number) => send(JSON.stringify({ key, want, at: fired(w, ago) }));
    expect(await say('long', -5_000)).toMatchObject({ took: 'new' });
    if (between) await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toHaveLength(between ? 1 : 0);
    w.wait(2_000);
    const out = JSON.stringify({ key, want: 'flat', at: fired(w) });
    expect(await send(out)).toMatchObject({ status: 200, took: 'new', want: 'flat' });
    for (let look = 0; look < 4; look += 1) await w.first.runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], stops: [] });
    // The next entry goes in, and neither the old way out nor an entry from before it does anything any more.
    w.wait(5_000);
    expect(await say('short', 0)).toMatchObject({ took: 'new' });
    await w.first.runs.tick();
    expect(await send(out)).toMatchObject({ took: 'again' });
    expect(await say('long', 3_000)).toMatchObject({ status: 409, code: 'trade.alert_overtaken' });
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toMatchObject([{ side: 'short' }]);
  });

  // Catches: a way out that is carried out after the entry which followed it, and with it takes away what that entry wanted.
  it('gets out first and then in again where both came before anything traded', async () => {
    const w = world();
    const { run, key } = await listening(w);
    const { send } = doorOf(w);
    const say = (want: string) => send(JSON.stringify({ key, want, at: fired(w) }));
    await say('long');
    await w.first.runs.tick();
    w.wait(60_000);
    await say('flat');
    w.wait(2_000);
    await say('long');
    for (let look = 0; look < 4; look += 1) await w.first.runs.tick();
    // In, out and in again.
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [{ side: 'long' }], stops: [{}], fills: { length: 3 } });
  });

  // Catches: an old key that still works, a key that reaches another run, and one that can be read in the database.
  it('hears only the newest key of a run, and none once it was ended or the run is over', async () => {
    const w = world();
    const { run, key } = await listening(w);
    const other = await listening(w);
    const { send } = doorOf(w);
    const say = (with_: string, ago = 0) => send(JSON.stringify({ key: with_, want: 'long', at: fired(w, ago) }));
    expect(await say(newAlertKey().key)).toMatchObject({ status: 401, code: 'trade.alert_key_unknown' });
    const next = newAlertKey();
    await w.first.store.setAlertKey(run, next.sha256, w.now());
    expect(await say(key)).toMatchObject({ status: 401 });
    expect(await say(next.key)).toMatchObject({ status: 200 });
    expect(await w.first.store.signals(other.run, 10)).toEqual([]);
    const kept = await db.sql`SELECT * FROM trade.quant_run_alert_keys`;
    expect(JSON.stringify(kept)).not.toContain(next.key);
    expect(await w.first.store.endAlertKey(run)).toBe(true);
    expect(await w.first.store.endAlertKey(run)).toBe(false);
    expect(await say(next.key)).toMatchObject({ status: 401 });
    await w.first.runs.all(w.person, { closes: false }, other.run.runId);
    expect(await say(other.key)).toMatchObject({ status: 410, code: 'trade.alert_run_over' });
  });

  // Catches: an alert that somebody held back, one with a clock that is wrong, and one that says anything else than the three words.
  it('takes no alert that is old, ahead of time or not to be read, and repeats none of it', async () => {
    const w = world();
    const { run, key } = await listening(w);
    const { send } = doorOf(w);
    const good = { key, want: 'long', at: fired(w) };
    for (const [body, status, code] of [
      [{ ...good, at: fired(w, 11 * 60_000) }, 409, 'trade.alert_late'],
      [{ ...good, at: fired(w, -60_000) }, 400, 'trade.alert_ahead'],
      [{ ...good, at: '{{timenow}}' }, 400, 'trade.alert_unreadable'],
      [{ ...good, want: 'buy' }, 400, 'trade.alert_unreadable'],
      [{ ...good, want: '{{strategy.market_position}}' }, 400, 'trade.alert_unreadable'],
      [{ ...good, key: `${key}'` }, 400, 'trade.alert_unreadable'],
      [{ want: 'long', at: fired(w) }, 400, 'trade.alert_unreadable'],
      [['long'], 400, 'trade.alert_unreadable'],
    ] as const) {
      const answer = await send(JSON.stringify(body));
      expect(answer).toMatchObject({ status, code });
      expect(JSON.stringify(answer)).not.toContain(key);
    }
    expect(await send(`key=${key}`, 'text/plain')).toMatchObject({ status: 400, code: 'trade.alert_unreadable' });
    expect((await send(JSON.stringify({ ...good, more: 'x'.repeat(3_000) }))).status).toBe(413);
    expect(await w.first.store.signals(run, 10)).toEqual([]);
  });

  // Catches: an address that stands open while strategies are switched off.
  it('is not there at all while strategies are off', async () => {
    const w = world();
    const { key } = await listening(w);
    expect(await doorOf(w, false).send(JSON.stringify({ key, want: 'long', at: fired(w) }))).toMatchObject({ status: 404 });
  });
});
