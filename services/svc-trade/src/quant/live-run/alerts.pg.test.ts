import Fastify from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { installTradeErrorHandler } from '../../error-handler.js';
import { ALERT_PATH, alertMessage, newAlertKey, registerAlertDoor, takeAlert } from './alerts.js';
import { moment, signalWorld, type SignalWorld } from './signal-runs.testkit.js';

const LOST = { definite: false, reason: 'timeout' } as const;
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

  // Catches: an alert that somebody held back for minutes and that closes what is open, though it is far too old to open what it wants.
  it.each([
    { want: 'long', ago: 120_000, stays: 'short', says: 'not opened: too long after the alert, so what is open stays open' },
    { want: 'long', ago: 1_000, stays: 'long', says: 'opened' },
    { want: 'flat', ago: 120_000, stays: null, says: 'closed' },
  ])('does with "$want" from $ago ms ago only what its age still allows', async ({ want, ago, stays, says }) => {
    const w = world();
    const { run, key } = await listening(w);
    const { send } = doorOf(w);
    await send(JSON.stringify({ key, want: 'short', at: fired(w) }));
    await w.first.runs.tick();
    w.wait(180_000);
    expect(await send(JSON.stringify({ key, want, at: fired(w, ago) }))).toMatchObject({ status: 200, took: 'new' });
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions.map(({ side }) => side)).toEqual(stays === null ? [] : [stays]);
    expect((await w.first.store.latestSignal(run))?.outcome).toBe(says);
  });

  // Catches: a turn round that began in time and is left half done, because its way out was refused or not answered the first time.
  it.each([
    { was: 'not answered', answer: () => LOST },
    {
      was: 'refused',
      answer: (w: SignalWorld) => ({
        definite: true as const,
        accepted: false as const,
        refusal: { venueId: 'practice', code: 'venue_rejected' as const, detail: 'TEST: not now' },
        asOf: w.now(),
      }),
    },
  ])('goes on with a way out that was $was, also when the alert has become old meanwhile', async ({ answer }) => {
    const w = world();
    const { run, key } = await listening(w);
    const { send } = doorOf(w);
    await send(JSON.stringify({ key, want: 'short', at: fired(w) }));
    await w.first.runs.tick();
    w.wait(60_000);
    await send(JSON.stringify({ key, want: 'long', at: fired(w) }));
    w.wire.submit = async () => answer(w);
    await w.first.runs.tick();
    w.wire.submit = null;
    w.wait(30_000);
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toEqual([]);
    expect((await w.first.store.latestSignal(run))?.outcome).toBe('not opened: too long after the signal');
  });

  // Catches: an entry that trades after the way out, because both came in the same millisecond or a second process has a clock that runs behind.
  it.each([
    { how: 'at the same moment', behind: 0 },
    { how: 'to a process whose clock runs behind', behind: 40 },
    { how: 'after it', behind: -40 },
  ])('lets the way out win that came in $how', async ({ behind }) => {
    const w = world();
    const { run, key } = await listening(w);
    await doorOf(w).send(JSON.stringify({ key, want: 'long', at: fired(w, -5_000) }));
    const flat = { key, want: 'flat', at: fired(w, -4_000) };
    expect(
      await takeAlert({ runs: w.first.live, store: w.first.store, now: () => new Date(w.now().getTime() - behind) }, flat),
    ).toMatchObject({ status: 200, took: 'new' });
    for (let look = 0; look < 3; look += 1) await w.first.runs.tick();
    expect((await w.look(run.subAccount)).positions).toEqual([]);
    expect((await w.first.store.latestSignal(run))?.outcome).toBe('not opened: a way out came in after it');
  });

  // Catches: an entry that opens although a way out came in while it was being worked out, and costs its fees twice.
  it.each([
    { when: 'while its figures are read', step: 'admitOpening' as const },
    { when: 'just before it is sent', step: 'mayLeave' as const },
  ])('opens nothing once a way out came in $when', async ({ step }) => {
    const w = world();
    const { run, key } = await listening(w);
    const { send } = doorOf(w);
    const { store, runs } = w.first;
    const say = (want: string, ago: number) => send(JSON.stringify({ key, want, at: fired(w, ago) }));
    const worth = (await w.look(run.subAccount)).equity;
    await say('long', -5_000);
    const wayOut = async () => {
      delete (store as Partial<typeof store>)[step];
      expect(await say('flat', -4_000)).toMatchObject({ took: 'new' });
    };
    const [admits, leaves] = [store.admitOpening.bind(store), store.mayLeave.bind(store)];
    if (step === 'admitOpening') store.admitOpening = async (...args) => wayOut().then(() => admits(...args));
    else store.mayLeave = async (...args) => wayOut().then(() => leaves(...args));
    for (let look = 0; look < 4; look += 1) await runs.tick();
    expect(await w.look(run.subAccount)).toMatchObject({ positions: [], fills: [], equity: worth });
    expect((await store.signals(run, 10)).map(({ outcome }) => outcome)).toEqual([expect.stringMatching(/^not opened: /), 'flat']);
    // The next one opens as ever.
    w.wait(10_000);
    await say('long', 0);
    await runs.tick();
    expect((await w.look(run.subAccount)).positions).toHaveLength(1);
  });

  // Catches: an alert that says "no answer yet" for ever, because a newer one took its place or the run was over before it.
  it.each([
    { how: 'a newer way out came while its order had no answer', next: 'flat', trades: true, says: ['opened', 'closed'] },
    {
      how: 'a newer entry came before it was looked at',
      next: 'short',
      trades: false,
      says: ['not opened: something newer came in after it', 'opened'],
    },
    { how: 'the run was stopped before it was looked at', next: null, trades: false, says: ['not opened: the run was over'] },
    { how: 'the run was stopped while its order had no answer', next: null, trades: true, says: ['opened'] },
  ])('says what became of every alert: $how', async ({ next, trades, says }) => {
    const w = world();
    const { run, key } = await listening(w);
    const { send } = doorOf(w);
    const say = (want: string) => send(JSON.stringify({ key, want, at: fired(w) }));
    await say('long');
    if (trades) {
      w.wire.submit = async (_prepared, forward) => {
        await forward();
        return LOST;
      };
      await w.first.runs.tick();
      expect((await w.first.store.latestSignal(run))?.outcome).toBeNull();
      w.wire.submit = null;
    }
    w.wait(5_000);
    if (next) await say(next);
    else await w.first.runs.all(w.person, { closes: true }, run.runId);
    for (let look = 0; look < 4; look += 1) await w.first.runs.tick();
    expect((await w.first.store.signals(run, 10)).map(({ outcome }) => outcome).toReversed()).toEqual(says);
  });

  // Catches: an old entry that is answered with "taken", though a newer way out was stored while it was being looked at.
  it('takes no entry in while something newer is just coming in', async () => {
    const w = world();
    const { run, key } = await listening(w);
    const at = (ago: number, want: string) => ({ key, want, at: fired(w, ago) });
    const door = { runs: w.first.live, store: w.first.store, now: w.now };
    const [looked, goesOn] = [moment(), moment()];
    const put = w.first.store.putSignal.bind(w.first.store);
    w.first.store.putSignal = async (...args) => {
      looked.now();
      await goesOn.is;
      return put(...args);
    };
    const older = takeAlert(door, at(5_000, 'long'));
    await looked.is;
    w.first.store.putSignal = put;
    expect(await takeAlert(door, at(0, 'flat'))).toMatchObject({ took: 'new' });
    goesOn.now();
    expect(await older).toMatchObject({ status: 409, code: 'trade.alert_overtaken' });
    expect(await w.first.store.signals(run, 10)).toHaveLength(1);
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
