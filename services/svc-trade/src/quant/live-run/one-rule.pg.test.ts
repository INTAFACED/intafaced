import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { partial } from '@intafaced/service-kit/testing';
import type { PreparedVenueAction, VenueIntent, VenueIntentKind } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../../trade-database.testkit.js';
import { AccountInUse, assertMayTouch, FUND_PREFIX, HARMLESS, OF_A_RUN, STRATEGY_AGENT } from '../../venue/account-use.js';
import { AccountUsedError } from '../../venue/user-venue-door.js';
import { moment, signalWorld, type SignalWorld } from './signal-runs.testkit.js';
import { liveApproveKey, liveFundKey, liveLiquidateKey, liveOrderKey, liveRenewKey, liveStopKey } from './store.js';

const DAY = 86_400_000;
const NOBODY = '0x00000000000000000000000000000000000000d9';

describe('one rule for everything that is signed for an account', () => {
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
    vi.restoreAllMocks();
    for (const one of worlds.splice(0)) one.close();
  });
  afterAll(async () => db?.drop(), 30_000);

  type Process = SignalWorld['first'];
  /** The next permission that this process sends waits right before its signature is stored. */
  const heldUp = ({ door }: Process) => {
    const [reached, goes] = [moment(), moment()];
    const submit = door.submit.bind(door);
    let isFirst = true;
    vi.spyOn(door, 'submit').mockImplementation(async (principal, key, ...rest) => {
      if (isFirst && key.includes(':approve')) {
        isFirst = false;
        reached.now();
        await goes.is;
      }
      return submit(principal, key, ...rest);
    });
    return { reached: reached.is, goes: goes.now };
  };
  const asked = (w: SignalWorld, subAccount: string) => ({ ...w.asked(subAccount), strategyId: 'signals' });
  const recordOf = async (w: SignalWorld, run: { readonly userId: string; readonly runId: string }) => {
    const r = await w.first.live.find(run.userId, run.runId);
    if (!r) throw new Error('no such run');
    return r;
  };
  const standing = async (w: SignalWorld, subAccount: string) =>
    (await w.venue.agents({ ...w.main, subAccount })).value.map(({ address }) => address.toLowerCase());

  it('sends no permission of a run that is over to the account of the one that trades there now', async () => {
    // Catches: a start that was stopped while its last signature was on its way took the permission away from the next strategy, which then couldn't close.
    const w = world();
    const subAccount = await w.account('1000');
    const old = asked(w, subAccount);
    await w.first.runs.start(w.person, {}, old, 'DE');
    const key = liveApproveKey('signals', old.runId);
    const prepared = (await w.first.door.stored(w.person, key))?.prepared as PreparedVenueAction;
    const late = heldUp(w.first);
    const sent = w.first.runs.submit(w.person, old.runId, key, await w.sign(prepared)).catch((error: unknown) => error);
    await late.reached;
    await w.first.live.move(w.userId, old.runId, ['signing'], { state: 'ended', endReason: 'user_stop' });

    const run = await w.begin(asked(w, subAccount));
    await w.signal(run, 'long');
    await w.first.runs.tick();
    const its = [(await recordOf(w, run)).agentAddress];
    expect(await standing(w, subAccount)).toEqual(its);
    late.goes();
    expect(await sent).toBeInstanceOf(AccountUsedError);
    expect(await standing(w, subAccount)).toEqual(its);

    await w.process().signals.stop(await recordOf(w, run), 'user_stop', true);
    await w.first.runs.tick();
    expect((await w.look(subAccount)).positions).toEqual([]);
  });

  it('sends no permission of a run that is over, also when nobody has the account', async () => {
    // Catches: a permission that nobody needs any more standing on an account, where the next start would have to wait for it.
    const w = world();
    const subAccount = await w.account('1000');
    const old = asked(w, subAccount);
    await w.first.runs.start(w.person, {}, old, 'DE');
    const key = liveApproveKey('signals', old.runId);
    const prepared = (await w.first.door.stored(w.person, key))?.prepared as PreparedVenueAction;
    const late = heldUp(w.first);
    const sent = w.first.runs.submit(w.person, old.runId, key, await w.sign(prepared)).catch((error: unknown) => error);
    await late.reached;
    await w.first.live.move(w.userId, old.runId, ['signing'], { state: 'ended', endReason: 'user_stop' });
    late.goes();
    expect(await sent).toMatchObject({ by: null });
    expect(await standing(w, subAccount)).toEqual([]);
  });

  it('sends no next permission of a stopped run once its account serves another, and says so', async () => {
    // Catches: the same with the permission that is given after 90 days, brought by one process while another one stops and starts.
    const w = world();
    const subAccount = await w.account('1000');
    const old = await w.begin(asked(w, subAccount));
    w.wait(85 * DAY);
    w.price(60_000);
    const record = await recordOf(w, old);
    const next = (await w.first.runs.renew(w.person, old.runId, null))!;
    const late = heldUp(w.first);
    const sent = w.first.runs
      .renew(w.person, old.runId, { actionKey: next.actionKey, signature: await w.sign(next.prepared) })
      .catch((error: unknown) => error);
    await late.reached;
    await w.process().signals.stop(record, 'user_stop', false);
    const run = await w.begin(asked(w, subAccount));
    const its = [(await recordOf(w, run)).agentAddress];
    w.wait(10_000);
    w.price(60_000);
    late.goes();
    expect(await sent).toMatchObject({ code: 'quant.live_request_invalid', status: 409 });
    expect(await standing(w, subAccount)).toEqual(its);
  });

  it.each([{ closes: false }, { closes: true }])(
    'gives a stopped run no permission that was made ready before that (closes: $closes)',
    async ({ closes }) => {
      // Catches: "Everything is off", and a moment later a new permission to trade that stands there for 90 days.
      const w = world();
      const subAccount = await w.account('1000');
      const run = await w.begin(asked(w, subAccount));
      await w.signal(run, 'long');
      await w.first.runs.tick();
      w.wait(85 * DAY);
      w.price(60_000);
      const its = [(await recordOf(w, run)).agentAddress];
      const next = (await w.first.runs.renew(w.person, run.runId, null))!;
      const late = heldUp(w.first);
      const sent = w.first.runs
        .renew(w.person, run.runId, { actionKey: next.actionKey, signature: await w.sign(next.prepared) })
        .catch((error: unknown) => error);
      await late.reached;
      await w.process().signals.stop(await recordOf(w, run), 'user_stop', closes);
      w.wait(10_000);
      w.price(60_000);
      late.goes();
      expect(await sent).toMatchObject({ code: 'quant.live_request_invalid', status: 409 });
      expect(await standing(w, subAccount)).toEqual(its);
      // One that is asked for afterwards is good for closing, and for nothing else.
      const after = await w.first.runs.renew(w.person, run.runId, null).catch((error: unknown) => error);
      if (!closes) return void expect(after).toMatchObject({ code: 'quant.run_not_running' });
      const { actionKey, prepared } = after as NonNullable<Awaited<ReturnType<typeof w.first.runs.renew>>>;
      expect(actionKey).not.toBe(next.actionKey);
      await w.first.runs.renew(w.person, run.runId, { actionKey, signature: await w.sign(prepared) });
      expect(await standing(w, subAccount)).not.toEqual(its);
      await w.first.runs.tick();
      expect((await w.look(subAccount)).positions).toEqual([]);
    },
  );

  it('sends a permission that was signed before the stop no more after it, and lets its person sign one that closes', async () => {
    // Catches: one whose answer got lost, which the next question sends once more past the rule. And that it stands in the way of the one that closes.
    const w = world();
    const subAccount = await w.account('1000');
    const run = await w.begin(asked(w, subAccount));
    await w.signal(run, 'long');
    await w.first.runs.tick();
    w.wait(85 * DAY);
    w.price(60_000);
    const its = [(await recordOf(w, run)).agentAddress];
    const { actionKey, prepared } = (await w.first.runs.renew(w.person, run.runId, null))!;
    const old = { actionKey, signature: await w.sign(prepared) };
    w.wire.submit = async () => ({ definite: false, reason: 'timeout' });
    await expect(w.first.runs.renew(w.person, run.runId, old)).rejects.toMatchObject({ code: 'quant.live_plan_unavailable' });
    w.wire.submit = null;
    await w.first.signals.stop(await recordOf(w, run), 'user_stop', true);
    w.wait(1_000);
    await expect(w.first.runs.renew(w.person, run.runId, old)).rejects.toMatchObject({ code: 'quant.live_request_invalid' });
    const next = (await w.first.runs.renew(w.person, run.runId, null))!;
    expect(next.actionKey).not.toBe(old.actionKey);
    expect(await standing(w, subAccount)).toEqual(its);
    await w.first.runs.renew(w.person, run.runId, { actionKey: next.actionKey, signature: await w.sign(next.prepared) });
    expect(await standing(w, subAccount)).not.toEqual(its);
    await w.first.runs.tick();
    expect((await w.look(subAccount)).positions).toEqual([]);
  });

  it('gives a stopped run no permission from the moment everything of it is closed', async () => {
    // Catches: the same second in which it closed the last of it and nobody has noted yet that it is done.
    const w = world();
    const subAccount = await w.account('1000');
    const run = await w.begin(asked(w, subAccount));
    await w.signal(run, 'long');
    await w.first.runs.tick();
    w.wait(85 * DAY);
    w.price(60_000);
    const its = [(await recordOf(w, run)).agentAddress];
    await w.first.signals.stop(await recordOf(w, run), 'user_stop', true);
    w.wait(1_000);
    const { actionKey, prepared } = (await w.first.runs.renew(w.person, run.runId, null))!;
    // Its stop at the exchange was first.
    w.price(59_000);
    expect((await w.look(subAccount)).positions).toEqual([]);
    expect((await w.first.store.terms(run))?.wantsFlat).toBe(true);
    for (const signed of [{ actionKey, signature: await w.sign(prepared) }, null])
      await expect(w.first.runs.renew(w.person, run.runId, signed)).rejects.toMatchObject({ code: 'quant.run_not_running' });
    expect(await standing(w, subAccount)).toEqual(its);
  });

  it.each([{ looks: 1 }, { looks: 2 }])(
    'gives a stopped run no permission once there is nothing left to close ($looks looks)',
    async ({ looks }) => {
      // Catches: one that was asked for to close something, and that arrives after the stop at the exchange or another process had closed it.
      const w = world();
      const subAccount = await w.account('1000');
      const run = await w.begin(asked(w, subAccount));
      await w.signal(run, 'long');
      await w.first.runs.tick();
      w.wait(85 * DAY);
      w.price(60_000);
      const its = [(await recordOf(w, run)).agentAddress];
      await w.first.signals.stop(await recordOf(w, run), 'user_stop', true);
      w.wait(1_000);
      const next = (await w.first.runs.renew(w.person, run.runId, null))!;
      const late = heldUp(w.first);
      const sent = w.first.runs
        .renew(w.person, run.runId, { actionKey: next.actionKey, signature: await w.sign(next.prepared) })
        .catch((error: unknown) => error);
      await late.reached;
      const other = w.process();
      for (let look = 0; look < looks; look += 1) await other.runs.tick();
      expect((await w.look(subAccount)).positions).toEqual([]);
      late.goes();
      expect(await sent).toMatchObject({ code: 'quant.live_request_invalid', status: 409 });
      expect(await standing(w, subAccount)).toEqual(its);
    },
  );

  const ALL: Readonly<Record<VenueIntentKind, true>> = {
    place_order: true,
    place_orders: true,
    amend_order: true,
    replace_order: true,
    move_trigger: true,
    cancel_order: true,
    cancel_orders: true,
    schedule_cancel: true,
    update_leverage: true,
    update_isolated_margin: true,
    set_position_mode: true,
    approve_agent: true,
    revoke_agent: true,
    sub_account_transfer: true,
    move_position: true,
    create_sub_account: true,
    approve_builder_fee: true,
    claim_rewards: true,
    set_referrer: true,
    withdraw: true,
    usd_send: true,
    market_margin_transfer: true,
    spot_perps_transfer: true,
    set_account_mode: true,
    vault_transfer: true,
    borrow: true,
    repay: true,
    staking_transfer: true,
    staking_delegate: true,
  };

  it('knows every kind of thing that can be signed, and lets past only what has a reason', async () => {
    // Catches: something signed for an account that nobody thought of, going past the run that trades there.
    const w = world();
    const subAccount = await w.account('1000');
    const run = await w.begin(asked(w, subAccount));
    const by = { user: w.userId, switches: ['strategy:somebody-else'], stops: 0 } as never;
    const touch = async (
      key: string,
      { intent, account = subAccount, sentBy = null }: { intent: object; account?: string; sentBy?: null | typeof by },
    ) =>
      db.sql
        .begin(async (tx) => {
          const prepared = partial<PreparedVenueAction>({
            venueId: 'practice',
            account: { ...w.main, subAccount: account },
            intent: intent as VenueIntent,
          });
          await assertMayTouch(
            tx,
            { userId: w.userId, businessKey: key, prepared, createdAt: w.now() },
            { at: w.now(), sentBy, movesSeen: null },
          );
          return 'signed';
        })
        .catch((error: unknown) => (error instanceof AccountInUse ? 'refused' : Promise.reject(error)));

    const passes = { hand: [] as string[], itself: [] as string[] };
    const byHand = async (kind: string) => (await touch('web:1', { intent: { kind, agentName: STRATEGY_AGENT } })) === 'signed';
    for (const kind of Object.keys(ALL)) {
      const intent = { kind, agentName: STRATEGY_AGENT };
      if (await byHand(kind)) passes.hand.push(kind);
      if ((await touch('rule:1', { intent, sentBy: by })) === 'signed') passes.itself.push(kind);
      // Where no run is, everything goes as before.
      expect(await touch('rule:1', { intent, account: NOBODY, sentBy: by }), kind).toBe('signed');
    }
    // While it trades, its person takes its permission away there and does nothing else by hand. What is about the main account isn't about this one.
    expect(passes.hand).toEqual([
      'revoke_agent',
      'create_sub_account',
      'approve_builder_fee',
      'claim_rewards',
      'set_referrer',
      'withdraw',
      'usd_send',
      'market_margin_transfer',
      'spot_perps_transfer',
      'set_account_mode',
      'vault_transfer',
      'borrow',
      'repay',
      'staking_transfer',
      'staking_delegate',
    ]);
    // What signs by itself touches no account that a run trades on: it may take orders back, and what is about the main account isn't about this one.
    expect(passes.itself).toEqual(Object.keys(ALL).filter((kind) => typeof HARMLESS[kind as VenueIntentKind] === 'string'));
    expect(await touch('web:1', { intent: { kind: 'approve_agent', agentName: 'phone' } })).toBe('signed');
    expect(await touch('web:1', { intent: { kind: 'a_new_kind' } })).toBe('refused');

    const other = randomUUID();
    const open = { kind: 'place_order' };
    for (const keyOf of [liveOrderKey, liveLiquidateKey, liveStopKey]) {
      expect(await touch(keyOf(run.runId, 1), { intent: open, sentBy: by })).toBe('signed');
      expect(await touch(keyOf(other, 1), { intent: open, sentBy: by })).toBe('refused');
    }
    const permission = { kind: 'approve_agent', agentName: STRATEGY_AGENT };
    for (const keyOf of [liveApproveKey, (id: string, one: string) => liveRenewKey(id, one, 2)]) {
      expect(await touch(keyOf('signals', run.runId), { intent: permission })).toBe('signed');
      expect(await touch(keyOf('signals', other), { intent: permission })).toBe('refused');
      // Its own run, but another account than its own.
      expect(await touch(keyOf('signals', run.runId), { intent: permission, account: NOBODY })).toBe('refused');
    }

    // From the press that stops it, all that a person signs themselves goes, but for a permission that would take the place of the run's.
    await w.signal(run, 'long');
    await w.first.runs.tick();
    await w.first.signals.stop(await recordOf(w, run), 'user_stop', true);
    const goes: string[] = [];
    for (const kind of Object.keys(ALL)) if (await byHand(kind)) goes.push(kind);
    expect(goes).toEqual(Object.keys(ALL).filter((kind) => kind !== 'approve_agent'));
  });

  it('has every key a run is signed for with on its list, and finds the run in it', () => {
    // Catches: a new kind of key for a run that nobody has asked the rule about.
    const run = randomUUID();
    const keys = [
      liveOrderKey(run, 3),
      liveLiquidateKey(run, 3),
      liveStopKey(run, 3),
      liveApproveKey('signals', run),
      liveRenewKey('signals', run, 2),
      liveFundKey('signals', run),
    ];
    const listed = Object.entries(OF_A_RUN);
    for (const key of keys) {
      const its = listed.filter(([prefix]) => key.startsWith(prefix));
      expect(its, key).toHaveLength(1);
      expect(its[0]?.[1].runOf(key), key).toBe(run);
    }
    expect(FUND_PREFIX in OF_A_RUN).toBe(true);
    const files = (at: string): string[] =>
      readdirSync(at, { withFileTypes: true }).flatMap((one) =>
        one.isDirectory() ? files(path.join(at, one.name)) : /(?<!\.test|\.testkit)\.ts$/.test(one.name) ? [path.join(at, one.name)] : [],
      );
    const written = files(path.resolve(import.meta.dirname, '../..')).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/['"`]((?:algo:[a-z-]+|run-close):)/g)].map(([, prefix]) => prefix ?? ''),
    );
    expect([...new Set(written)].filter((prefix) => !listed.some(([known]) => prefix.startsWith(known)))).toEqual([]);
    expect(new Set(written).size).toBeGreaterThan(5);
  });
});
