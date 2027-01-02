import { describe, expect, it } from 'vitest';
import {
  EMPTY_SAFE_MONEY_PREFERENCE,
  SAFE_MONEY_NAMESPACE,
  safeMoneyPreferenceValueSchema,
  type SafeMoneyPreferenceValue,
} from '@intafaced/contracts/safe-money-preferences';
import type { ApiClient, ApiResult } from '../../../../shared/api.ts';
import { CONFLICT } from '../../../../features/watchlists/rebase.ts';
import { impactLine } from '../../../base/draft-impact-words.ts';
import type { Bill, Dec, Holding, Known, Live, Who } from '../../../plug.ts';
import type { Line, Silence } from '../../../plug/lines.ts';
import type { Place, Way } from '../../../plug/money.ts';
import { SAFE_DIP_HOLD_MS, SAFE_NORMAL_HOLD_MS } from '../../../plug/safe-money.ts';
import type { Way as AlertWay } from '../../../plug/markets.ts';
import { createLines } from '../live.ts';
import { EMPTY_NOTICE_MEMORY, type NoticeMemory } from '../urgent-notice.ts';
import { LOADING, type Answer, type Store } from '../../store.ts';
import type { Have } from '../../money/have.ts';
import { buildImpactAccount } from '../../risk/impact-adapter.ts';
import { assessDraftImpact } from '../../risk/draft-impact.ts';
import { createSafeMoneyPart } from './adapter.ts';
import { createSafeMoneyRemote, readSafeMoney, type LegacyStorageLike, type SafeMoneyRecord } from './remote.ts';

const partial = <T>(some: Partial<T>): T => some as T;

const NOW = Date.UTC(2026, 11, 26, 10, 0, 0);
const DAY_MS = 86_400_000;
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';

function makeStore<T>(initial: T): Store<T> & { set(next: T): void } {
  let value = initial;
  const watchers = new Set<() => void>();
  return {
    read: () => value,
    watch(fn) {
      watchers.add(fn);
      return () => void watchers.delete(fn);
    },
    set(next) {
      value = next;
      for (const fn of watchers) fn();
    },
  };
}

function makeKept<T>(initial: Known<T>): {
  readonly read: () => Known<T>;
  readonly watch: (fn: () => void) => () => void;
  readonly set: (next: T) => void;
  readonly setKnown: (next: Known<T>) => void;
} {
  const box = makeStore<Known<T>>(initial);
  return {
    read: box.read,
    watch: box.watch,
    set(next) {
      box.set({ is: 'known', value: next, at: NOW });
    },
    setKnown(next) {
      box.set(next);
    },
  };
}

function makeMemoryStorage(seed: Record<string, string> = {}): LegacyStorageLike & { dump(): Record<string, string> } {
  const map = new Map<string, string>(Object.entries(seed));
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

/** Simulated `svc-identity` `money.safe` store with strict per-user rows, CAS `ifVersion`, and offline toggle. */
function makeFakeIdentityServer() {
  const rows = new Map<string, { version: number; value: SafeMoneyPreferenceValue }>();
  let offline = false;
  let failSets = false;
  let setCalls = 0;
  let beforeSet: (() => Promise<void> | void) | null = null;

  const getRow = (user: string): SafeMoneyRecord => {
    const row = rows.get(user.toLowerCase());
    return row ? { version: row.version, value: structuredClone(row.value) } : { version: 0, value: null };
  };

  const apiFor = (user: () => string | null): ApiClient =>
    partial<ApiClient>({
      call: (async (proc: { name: string }, input: Record<string, unknown>): Promise<ApiResult<unknown>> => {
        if (offline) return { ok: false, reason: 'unreachable', status: 0, message: 'network offline' };
        const u = user();
        if (!u) return { ok: false, reason: 'unauthorized', status: 401, message: 'unauthenticated' };
        const key = u.toLowerCase();
        if (proc.name === 'identity.preferences.get') {
          const cur = getRow(key);
          return { ok: true, data: { namespace: SAFE_MONEY_NAMESPACE, version: cur.version, value: cur.value } };
        }
        if (proc.name === 'identity.preferences.set') {
          setCalls += 1;
          if (beforeSet) {
            const hook = beforeSet;
            beforeSet = null;
            await hook();
          }
          if (offline || failSets) return { ok: false, reason: 'error', status: 500, message: 'server error' };
          const parsed = safeMoneyPreferenceValueSchema.safeParse(input.value);
          if (!parsed.success) return { ok: false, reason: 'error', status: 412, message: 'identity.preferences_value_invalid' };
          const cur = rows.get(key);
          const curVersion = cur?.version ?? 0;
          if (input.ifVersion !== curVersion) {
            return { ok: false, reason: 'error', status: 409, message: CONFLICT };
          }
          const nextVersion = curVersion + 1;
          rows.set(key, { version: nextVersion, value: structuredClone(parsed.data) });
          return {
            ok: true,
            data: { namespace: SAFE_MONEY_NAMESPACE, version: nextVersion, value: structuredClone(parsed.data), outcome: 'stored' },
          };
        }
        return { ok: false, reason: 'not_mounted', status: 404, message: 'unknown' };
      }) as ApiClient['call'],
    });

  return {
    rows,
    getRow,
    apiFor,
    get setCalls() {
      return setCalls;
    },
    setOffline(next: boolean) {
      offline = next;
    },
    setFailSets(next: boolean) {
      failSets = next;
    },
    onNextSet(fn: () => Promise<void> | void) {
      beforeSet = fn;
    },
  };
}

function makeDevice(
  server: ReturnType<typeof makeFakeIdentityServer>,
  initialUser: string | null,
  legacyBox: LegacyStorageLike | null = makeMemoryStorage(),
  nowRef: { now: number } = { now: NOW },
) {
  const userId = makeStore<string | null>(initialUser);
  const reads = new Map<string, ReturnType<typeof makeStore<Answer<SafeMoneyRecord>>>>();
  const cellFor = (u: string) => {
    let c = reads.get(u);
    if (!c) {
      c = makeStore<Answer<SafeMoneyRecord>>(LOADING);
      reads.set(u, c);
    }
    return c;
  };
  const refresh = async (u = userId.read()) => {
    if (!u) return;
    const api = server.apiFor(() => userId.read());
    const res = await readSafeMoney(api);
    const cell = cellFor(u);
    if (res.ok) {
      cell.set({ value: { version: res.data.version, value: res.data.value }, at: nowRef.now });
    } else {
      const prev = cell.read();
      cell.set(
        'value' in prev
          ? { value: prev.value, at: prev.at, late: true }
          : { missing: 'unread', why: 'Your safe money and bills can’t be read right now.' },
      );
    }
  };
  const remote = createSafeMoneyRemote({
    api: () => server.apiFor(() => userId.read()),
    userId,
    read: (u) => cellFor(u),
    again: (u) => void refresh(u),
    legacyBox,
    shared: () => ({ tellOtherTabs: () => undefined, leave: () => undefined }),
    now: () => nowRef.now,
  });
  return { userId, remote, refresh };
}

describe('cross-device safe money, bills, and dismissals sync (remote.ts)', () => {
  // Catches: "Later" on today's loss coming straight back when Home is opened again.
  it('keeps the worst-day offer quiet after a reload only for this person and this trading day', async () => {
    const server = makeFakeIdentityServer();
    const reset = Date.UTC(2026, 11, 27);
    const visit = async (user: string, now: number) => {
      const device = makeDevice(server, user, makeMemoryStorage(), { now });
      await device.refresh();
      const known = <T>(value: T) => makeStore({ is: 'known' as const, value, at: now });
      const { lines } = createLines({
        mode: () => 'test',
        account: known({ equity: '6000', free: '6000', withdrawable: '6000', marginUsed: '0', openProfit: '0' }),
        positions: known([]),
        orders: known([]),
        markets: known([]),
        quotes: known({}),
        dangers: known([]),
        rules: known({
          dayLoss: { now: null, coming: null },
          pause: { now: null, coming: null },
          count: { now: null, coming: null },
          done: null,
          today: { lost: '485.78', trades: null, until: now < reset ? reset : reset + DAY_MS },
          met: null,
        }),
        silence: device.remote.store.silence,
        dayOffered: device.remote.store.dayOffered,
        on: true,
        now: () => now,
      });
      const shown = lines.now.read();
      expect(shown.is).toBe('known');
      return { lines, device, line: shown.is === 'known' ? shown.value : undefined };
    };
    const first = await visit(ALICE, NOW);
    const id = 'day:lost:2026-12-26';
    expect(first.line?.id).toBe(id);
    first.lines.ignore(first.line!);
    expect(first.lines.now.read()).toMatchObject({ is: 'known', value: null });
    await first.device.remote.flush();
    first.device.userId.set(BOB);
    await first.device.refresh();
    expect(first.lines.now.read()).toMatchObject({ is: 'known', value: { id } });
    expect((await visit(ALICE, NOW + 1000)).line).toBeNull();
    expect((await visit(ALICE, reset - 1)).line).toBeNull();
    expect((await visit(ALICE, reset)).line?.id).toBe('day:lost:2026-12-27');
    expect(server.getRow(ALICE).value).toMatchObject({ dayOffered: false, silence: { ignored: { [id]: 1 }, until: { [id]: reset } } });
  });

  // Catches: a pot somebody made that is gone on their other device, or one person's pots under another's account.
  it('keeps pots with the figure on both devices, and only for their owner', async () => {
    const server = makeFakeIdentityServer(),
      clock = { now: NOW },
      desk = makeDevice(server, ALICE, makeMemoryStorage(), clock),
      phone = makeDevice(server, ALICE, makeMemoryStorage(), clock),
      said = (d: typeof desk) => {
        const now = d.remote.store.read();
        return now.is === 'known' ? [now.value.target, ...(now.value.pots ?? []).map((p) => `${p.name} ${p.amount}`)] : now.is;
      };
    expect(desk.remote.store.addPot!('Tax', '500', clock.now)).toBe(false); // not read yet
    await desk.refresh();
    await phone.refresh();
    expect(desk.remote.store.addPot!('  Tax ', '500', clock.now)).toBe(true);
    await desk.remote.flush();
    // The phone hasn't heard of it, and adds its own.
    expect(phone.remote.store.addPot!('Holiday', '300.50', clock.now)).toBe(true);
    await phone.remote.flush();
    await desk.refresh();
    expect(said(desk)).toEqual(['800.5', 'Tax 500', 'Holiday 300.5']);
    expect(said(phone)).toEqual(said(desk));

    const now = desk.remote.store.read();
    expect(desk.remote.store.removePot!(now.is === 'known' ? now.value.pots![0]!.id : '', clock.now)).toBe(true);
    await desk.remote.flush();
    await phone.refresh();
    expect(said(phone)).toEqual(['800.5', 'Holiday 300.5']);

    desk.userId.set(BOB);
    await desk.refresh();
    expect(said(desk)).toEqual([null]);
  });

  it('syncs Desk -> Phone -> Desk for safe money, bills, and dismissals', async () => {
    const server = makeFakeIdentityServer();
    const clock = { now: NOW };
    const desk = makeDevice(server, ALICE, makeMemoryStorage(), clock);
    const phone = makeDevice(server, ALICE, makeMemoryStorage(), clock);

    await desk.refresh();
    await phone.refresh();

    // Desk sets $8,000 safe money and Rent $2,000
    expect(desk.remote.store.setTarget('8000', clock.now)).toBe(true);
    desk.remote.bills.set([{ id: 'bill:rent', name: 'Rent', amount: '2000', dueAt: NOW + 5 * DAY_MS, dueDays: 5 }]);
    await desk.remote.flush();

    // Phone reads -> sees exact $8,000 + Rent $2,000
    await phone.refresh();
    expect(phone.remote.store.read()).toMatchObject({ is: 'known', value: { target: '8000' } });
    expect(phone.remote.bills.read()).toMatchObject({
      is: 'known',
      value: [expect.objectContaining({ id: 'bill:rent', name: 'Rent', amount: '2000' })],
    });

    // Phone changes target to $6,500, adds Power $120.50, and puts away a line (dismissal + 3 ignores)
    clock.now += 5_000;
    expect(phone.remote.store.setTarget('6500', clock.now)).toBe(true);
    const curBills = phone.remote.bills.read();
    const list: readonly Bill[] = curBills.is === 'known' ? curBills.value : [];
    phone.remote.bills.set([...list, { id: 'bill:power', name: 'Power', amount: '120.50', dueAt: NOW + 9 * DAY_MS, dueDays: 9 }]);
    const line: Line = {
      id: 'start:safe-shortfall',
      moment: 'start',
      urgency: 'safe-money',
      words: 'Your $6,500 safe money is still in trading. Move it out?',
      button: 'Move $6,501',
      press: { do: 'move', asset: 'USDC', amount: '6501', from: 'trading', to: 'wallet' },
      stake: '6500',
      until: NOW + DAY_MS,
    };
    phone.remote.store.dismiss(line, clock.now);
    await phone.remote.flush();

    // Desk refreshes -> sees $6,500, both bills, and the dismissal (sentence stays put away on Desk!)
    await desk.refresh();
    expect(desk.remote.store.read()).toMatchObject({ is: 'known', value: { target: '6500' } });
    const deskBills = desk.remote.bills.read();
    expect(deskBills.is === 'known' && deskBills.value.map((b) => [b.id, b.amount])).toEqual([
      ['bill:rent', '2000'],
      ['bill:power', '120.5'],
    ]);
    const deskSil = desk.remote.store.silence.read();
    expect(deskSil.is === 'known' && deskSil.value.until?.['start:safe-shortfall']).toBe(NOW + DAY_MS);
  });

  it('converges concurrent Desk & Phone writes to the exact same figure and preserves independent field edits', async () => {
    const server = makeFakeIdentityServer();
    const clock = { now: NOW };
    const desk = makeDevice(server, ALICE, makeMemoryStorage(), clock);
    const phone = makeDevice(server, ALICE, makeMemoryStorage(), clock);

    await desk.refresh();
    await phone.refresh();

    // Seed v1
    desk.remote.store.setTarget('5000', clock.now);
    await desk.remote.flush();
    await desk.refresh();
    await phone.refresh();

    // Concurrent independent edits on v1: Desk changes target to $8,000 WHILE Phone adds Rent $2,000!
    // Force Desk's write to pause right before hitting server so Phone lands v2 first and Desk hits CONFLICT -> rebase!
    server.onNextSet(async () => {
      phone.remote.bills.set([{ id: 'bill:rent', name: 'Rent', amount: '2000', dueAt: NOW + 5 * DAY_MS, dueDays: 5 }]);
      await phone.remote.flush();
    });
    clock.now += 1000;
    desk.remote.store.setTarget('8000', clock.now);
    await desk.remote.flush();
    await desk.refresh();
    await phone.refresh();

    // BOTH Desk's $8,000 AND Phone's Rent $2,000 survive and BOTH devices agree!
    expect(desk.remote.store.read()).toMatchObject({ is: 'known', value: { target: '8000' } });
    expect(phone.remote.store.read()).toMatchObject({ is: 'known', value: { target: '8000' } });
    expect(desk.remote.bills.read()).toMatchObject({ is: 'known', value: [expect.objectContaining({ id: 'bill:rent', amount: '2000' })] });
    expect(phone.remote.bills.read()).toMatchObject({ is: 'known', value: [expect.objectContaining({ id: 'bill:rent', amount: '2000' })] });

    // Concurrent SAME-FIELD edits on v3: Desk sets $9,000 while Phone sets $7,500 -> rebase converges BOTH devices to the same figure!
    server.onNextSet(async () => {
      phone.remote.store.setTarget('7500', clock.now + 10);
      await phone.remote.flush();
    });
    desk.remote.store.setTarget('9000', clock.now + 10);
    await desk.remote.flush();
    await desk.refresh();
    await phone.refresh();

    const deskTarget = desk.remote.store.read();
    const phoneTarget = phone.remote.store.read();
    expect(deskTarget.is === 'known' && phoneTarget.is === 'known' && deskTarget.value.target === phoneTarget.value.target).toBe(true);
    expect(deskTarget.is === 'known' && deskTarget.value.target).toBe('9000');
  });

  it('migrates legacy browser localStorage ONCE, never overwrites newer/non-empty server data, and never leaks another user’s keys', async () => {
    const server = makeFakeIdentityServer();
    const storage = makeMemoryStorage({
      [`intafaced.next.${ALICE}:0xabc:hl:own.safe-money`]: JSON.stringify({ target: '4000', updatedAt: NOW - 5000, winHandledAt: null }),
      [`intafaced.next.${ALICE}:0xabc:hl:own.upcoming-bills`]: JSON.stringify([
        { id: 'bill:rent', name: 'Rent', amount: '2000', dueAt: NOW + 4 * DAY_MS, dueDays: 4 },
      ]),
      [`intafaced.next.${ALICE}:0xabc:hl:own.one-line-silence`]: JSON.stringify({ ignored: { 'leave:BTC-PERP:no-stop': 3 } }),
      [`intafaced.next.${ALICE}:0xabc:hl:own.one-line-day-offered`]: JSON.stringify(true),
      // Bob's browser key on the same shared computer -> MUST NEVER be read for Alice!
      [`intafaced.next.${BOB}:0xdef:hl:own.safe-money`]: JSON.stringify({ target: '99999', updatedAt: NOW, winHandledAt: null }),
    });

    // Case 1: Server already has NEWER $8,000 for Alice -> migration keeps $8,000 and merges in Alice's browser Rent + dismissals (never Bob's $99,999!)
    server.rows.set(ALICE, {
      version: 1,
      value: { ...EMPTY_SAFE_MONEY_PREFERENCE, target: '8000', targetUpdatedAt: NOW },
    });
    const aliceMac = makeDevice(server, ALICE, storage);
    await aliceMac.refresh();
    // Trigger read to initiate migration
    aliceMac.remote.store.read();
    await aliceMac.remote.flush();
    await aliceMac.refresh();

    const migrated = server.getRow(ALICE);
    expect(migrated.value?.target).toBe('8000'); // newer server figure preserved!
    expect(migrated.value?.bills).toHaveLength(1);
    expect(migrated.value?.bills[0]?.name).toBe('Rent');
    expect(migrated.value?.silence.ignored['leave:BTC-PERP:no-stop']).toBe(3);
    expect(migrated.value?.dayOffered).toBe(true);
    expect(server.getRow(BOB).version).toBe(0);

    // Case 2: Clear target on Phone -> reopening Alice's Mac MUST NOT resurrect the old $4,000 from localStorage!
    const alicePhone = makeDevice(server, ALICE, makeMemoryStorage());
    await alicePhone.refresh();
    alicePhone.remote.store.setTarget(null, NOW + 10_000);
    await alicePhone.remote.flush();

    const aliceMacReload = makeDevice(server, ALICE, storage);
    const writesBefore = server.setCalls;
    await aliceMacReload.refresh();
    aliceMacReload.remote.store.read();
    await aliceMacReload.remote.flush();
    expect(server.setCalls).toBe(writesBefore); // already migrated once -> zero writes!
    expect(aliceMacReload.remote.store.read()).toMatchObject({ is: 'known', value: { target: null } });

    // Case 3: Empty browser NEVER writes empty data over a server record
    const emptyStorage = makeMemoryStorage();
    server.rows.set(BOB, { version: 1, value: { ...EMPTY_SAFE_MONEY_PREFERENCE, target: '3000', targetUpdatedAt: NOW } });
    const bobEmptyBrowser = makeDevice(server, BOB, emptyStorage);
    const beforeEmpty = server.setCalls;
    await bobEmptyBrowser.refresh();
    bobEmptyBrowser.remote.store.read();
    await bobEmptyBrowser.remote.flush();
    expect(server.setCalls).toBe(beforeEmpty);
    expect(server.getRow(BOB).value?.target).toBe('3000');
  });

  it('aborts an in-flight write if the signed-in user switches mid-flight', async () => {
    const server = makeFakeIdentityServer();
    const device = makeDevice(server, ALICE, makeMemoryStorage());
    await device.refresh();

    server.onNextSet(() => {
      // Simulate Alice signing out and Bob signing in before a conflict retry
      device.userId.set(BOB);
    });
    // Force a conflict on Alice's v0 write by pre-seeding Alice v1
    server.rows.set(ALICE, { version: 1, value: { ...EMPTY_SAFE_MONEY_PREFERENCE, target: '1000', targetUpdatedAt: NOW } });
    device.remote.store.setTarget('9000', NOW + 100);
    await device.remote.flush();

    // Bob's account MUST remain untouched!
    expect(server.getRow(BOB).version).toBe(0);
    expect(server.getRow(BOB).value).toBeNull();
  });

  it('is strictly honest when offline / unread: never acts as if nothing were set, protects deposits, never slows withdrawals', async () => {
    const server = makeFakeIdentityServer();
    server.setOffline(true);
    const device = makeDevice(server, ALICE, makeMemoryStorage());

    // Initial state while loading -> silent on Home/Desk/Phone/ASK (Tester 7 invariant!)
    const who = makeStore<Known<Who>>({ is: 'known', value: partial<Who>({ as: 'person' }), at: NOW });
    const have = makeStore<Known<Have>>({
      is: 'known',
      value: {
        everything: '7500',
        places: [
          partial<Place>({ where: 'trading', name: 'Trading', keptBy: 'HL', value: '5000', mayLeave: '5000', stuck: [], read: 'known' }),
          partial<Place>({
            where: 'wallet',
            name: 'Your wallet',
            keptBy: 'Only you',
            value: '2500',
            mayLeave: '2500',
            stuck: [],
            read: 'known',
          }),
        ],
        holdings: [
          { asset: 'USDC', name: 'USD Coin', where: 'trading', amount: '5000', value: '5000', change24h: '0' } as Holding,
          { asset: 'USDC', name: 'USD Coin', where: 'wallet', amount: '2500', value: '2500', change24h: '0' } as Holding,
        ],
        gaps: [],
        flying: [],
        copied: false,
      },
      at: NOW,
    });
    const ways: Live<readonly Way[]> = makeStore<Known<readonly Way[]>>({ is: 'known', value: [], at: NOW });
    const part = createSafeMoneyPart({
      mode: () => 'test',
      who,
      store: device.remote.store,
      bills: device.remote.bills,
      have,
      risked: () => null,
      venueMarkets: () => [],
      tradingWithdrawable: () => '5000',
      tradingStays: () => false,
      ways,
      moves: makeStore({ is: 'known', value: [], at: NOW }),
      leftRead: makeStore(true),
      explained: makeStore(true),
      trades: makeStore({ is: 'known', value: [], at: NOW }),
      platformFeeBps: () => '0',
      moneyPreview: (d) => ({ amount: d.amount === 'all' ? '1000' : (d.amount as Dec) }),
      saveError: device.remote.saveError,
      retry: device.remote.retry,
      now: () => NOW,
    });

    // While loading -> status is loading, line is completely silent
    expect(part.status.read()).toEqual({ is: 'loading' });
    expect(part.line.read()).toMatchObject({ is: 'known', value: null });

    // Offline read fails -> status & store & bills are ALL 'unknown', NEVER 'known' empty!
    await device.refresh();
    expect(device.remote.store.read().is).toBe('unknown');
    expect(device.remote.bills.read().is).toBe('unknown');
    expect(part.status.read().is).toBe('unknown');

    // Blind write while offline/unread -> refused (returns false)
    expect(part.setTarget('1000')).toBe(false);

    // Home/Desk line reports honest unread (never pretends unset/covered)
    const startLine = part.line.read();
    expect(startLine.is === 'known' && startLine.value?.unread).toBe(true);
    expect(startLine.is === 'known' && startLine.value?.words).toContain('can’t be checked');

    // Moving money INTO trading while offline -> NEVER says clear! Shows "Cancel move" + slower Hold!
    const depositCheck = part.checkMove({ do: 'move', asset: 'USDC', amount: '500', from: 'wallet', to: 'trading' });
    expect(depositCheck.is).toBe('unknown');
    expect(depositCheck.holdMs).toBe(SAFE_DIP_HOLD_MS);
    expect(depositCheck.line?.button).toBe('Cancel move');

    // Withdrawing OUT of trading while offline -> NEVER slowed or blocked!
    const withdrawCheck = part.checkMove({ do: 'move', asset: 'USDC', amount: '500', from: 'trading', to: 'wallet' });
    expect(withdrawCheck.is).toBe('clear');
    expect(withdrawCheck.holdMs).toBe(SAFE_NORMAL_HOLD_MS);

    // Order draft-impact while safe money/bills unread -> honest unknown, NEVER says safe!
    const impactAccount = buildImpactAccount({
      account: {
        mode: 'standard',
        equity: '5000',
        crossAvailable: '5000',
        positions: [],
        orders: [],
        markets: [],
      } as never,
      venueMarkets: [
        {
          symbol: 'BTC-PERP',
          kind: 'perp',
          tickSize: '1',
          mark: { known: true, value: '100000' },
          takerFeeBps: { known: true, value: '5' },
          makerFeeBps: { known: true, value: '2' },
          funding: { known: true, value: { rate: '0', intervalSeconds: 3600 } },
          listedBy: { known: true, value: { kind: 'native' } },
          marginTiers: {
            known: true,
            value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025', maintenanceDeduction: '0' }],
          },
        } as never,
      ],
      tradingWithdrawable: '5000',
      safeOutsideCash: '2500',
      bills: [],
      safeMoneyTarget: null,
      safeMoneyUnread: true,
      draftBook: null,
      draftMarketId: 'BTC-PERP',
      now: NOW,
    });
    const impact = assessDraftImpact(impactAccount, {
      symbol: 'BTC-PERP',
      side: 'long',
      kind: 'market',
      size: '0.01',
      leverage: 5,
      marginMode: 'cross',
    });
    expect(impact.unknownReasons.length).toBeGreaterThan(0);

    // Syncing dismissals across createLines on two devices
    server.setOffline(false);
    await device.refresh();
    const linesA = createLines({
      mode: () => 'test',
      account: makeStore({
        is: 'known',
        value: { equity: '5000', free: '5000', withdrawable: '5000', marginUsed: '0', openProfit: '0' },
        at: NOW,
      }),
      positions: makeStore({ is: 'known', value: [], at: NOW }),
      orders: makeStore({ is: 'known', value: [], at: NOW }),
      markets: makeStore({ is: 'known', value: [], at: NOW }),
      quotes: makeStore({ is: 'known', value: {}, at: NOW }),
      dangers: makeStore({ is: 'known', value: [], at: NOW }),
      silence: device.remote.store.silence,
      dayOffered: device.remote.store.dayOffered,
      on: true,
      now: () => NOW,
    });
    linesA.lines.dismiss({ id: 'day:offer', moment: 'day', urgency: 'day-limit', until: NOW + DAY_MS });
    await device.remote.flush();
    expect(server.getRow(ALICE).value?.dayOffered).toBe(true);
    expect(server.getRow(ALICE).value?.silence.until?.['day:offer']).toBe(NOW + DAY_MS);
  });

  it('guards all six audit regressions: dropped-connection deposit check, deleted-bill tombstones, corrupt legacy targets, throwing storage, concurrent ignore increments, and unread silence suppression', async () => {
    // 1. After an empty read succeeds and then connection drops, a $500 deposit MUST NOT return clear and saves MUST be refused!
    const server = makeFakeIdentityServer();
    const clock = { now: NOW };
    const desk = makeDevice(server, ALICE, makeMemoryStorage(), clock);
    await desk.refresh();
    expect(desk.remote.store.read()).toMatchObject({ is: 'known', value: { target: null } });

    const who = makeStore<Known<Who>>({ is: 'known', value: partial<Who>({ as: 'person' }), at: NOW });
    const have = makeStore<Known<Have>>({
      is: 'known',
      value: {
        everything: '7500',
        places: [
          partial<Place>({ where: 'trading', name: 'Trading', keptBy: 'HL', value: '5000', mayLeave: '5000', stuck: [], read: 'known' }),
          partial<Place>({
            where: 'wallet',
            name: 'Your wallet',
            keptBy: 'Only you',
            value: '2500',
            mayLeave: '2500',
            stuck: [],
            read: 'known',
          }),
        ],
        holdings: [
          { asset: 'USDC', name: 'USD Coin', where: 'trading', amount: '5000', value: '5000', change24h: '0' } as Holding,
          { asset: 'USDC', name: 'USD Coin', where: 'wallet', amount: '2500', value: '2500', change24h: '0' } as Holding,
        ],
        gaps: [],
        flying: [],
        copied: false,
      },
      at: NOW,
    });
    const part = createSafeMoneyPart({
      mode: () => 'test',
      who,
      store: desk.remote.store,
      bills: desk.remote.bills,
      have,
      risked: () => null,
      venueMarkets: () => [],
      tradingWithdrawable: () => '5000',
      tradingStays: () => false,
      ways: makeStore<Known<readonly Way[]>>({ is: 'known', value: [], at: NOW }),
      moves: makeStore({ is: 'known', value: [], at: NOW }),
      leftRead: makeStore(true),
      explained: makeStore(true),
      trades: makeStore({ is: 'known', value: [], at: NOW }),
      platformFeeBps: () => '0',
      moneyPreview: (d) => ({ amount: d.amount === 'all' ? '500' : (d.amount as Dec) }),
      now: () => clock.now,
    });

    server.setOffline(true);
    await desk.refresh();
    expect(desk.remote.store.read().is).toBe('unknown');
    expect(part.status.read().is).toBe('unknown');
    expect(part.setTarget('1000')).toBe(false);
    const depositAfterDrop = part.checkMove({ do: 'move', asset: 'USDC', amount: '500', from: 'wallet', to: 'trading' });
    expect(depositAfterDrop.is).toBe('unknown');
    expect(depositAfterDrop.holdMs).toBe(SAFE_DIP_HOLD_MS);
    expect(depositAfterDrop.line?.button).toBe('Cancel move');

    // 2 & 3a. Legacy migration MUST NOT resurrect server-deleted bills and corrupt legacy target MUST NOT wipe valid $8,000 server target!
    server.setOffline(false);
    server.rows.set(ALICE, {
      version: 2,
      value: {
        ...EMPTY_SAFE_MONEY_PREFERENCE,
        target: '8000',
        targetUpdatedAt: NOW - 10_000,
        removedBills: { 'bill:rent': NOW - 5_000 },
      },
    });
    const oldBrowser = makeMemoryStorage({
      [`intafaced.next.${ALICE}:0xabc:hl:own.safe-money`]: JSON.stringify({
        target: 'corrupt-junk',
        updatedAt: NOW + 99_999,
        winHandledAt: null,
      }),
      [`intafaced.next.${ALICE}:0xabc:hl:own.upcoming-bills`]: JSON.stringify([
        { id: 'bill:rent', name: 'Rent', amount: '200', dueAt: NOW + 4 * DAY_MS, dueDays: 4 },
      ]),
    });
    const legacyDevice = makeDevice(server, ALICE, oldBrowser, clock);
    await legacyDevice.refresh();
    legacyDevice.remote.store.read();
    await legacyDevice.remote.flush();
    expect(server.getRow(ALICE).value?.target).toBe('8000');
    expect(server.getRow(ALICE).value?.bills).toEqual([]);

    // 3b. Failing storage scan MUST NOT mark migrated permanently -> migrates once storage recovers!
    server.rows.delete(BOB);
    let throwStorage = true;
    const realBobStorage = makeMemoryStorage({
      [`intafaced.next.${BOB}:0xabc:hl:own.safe-money`]: JSON.stringify({ target: '3500', updatedAt: NOW - 1000, winHandledAt: null }),
    });
    const flakyStorage: LegacyStorageLike = {
      get length() {
        if (throwStorage) throw new Error('storage busy');
        return realBobStorage.length;
      },
      key: (i) => realBobStorage.key(i),
      getItem: (k) => realBobStorage.getItem(k),
      setItem: (k, v) => realBobStorage.setItem(k, v),
    };
    const bobDevice = makeDevice(server, BOB, flakyStorage, clock);
    await bobDevice.refresh();
    bobDevice.remote.store.read();
    await bobDevice.remote.flush();
    expect(server.getRow(BOB).version).toBe(0);
    throwStorage = false;
    await bobDevice.refresh();
    bobDevice.remote.store.read();
    await bobDevice.remote.flush();
    expect(server.getRow(BOB).value?.target).toBe('3500');

    // 4a. Two devices starting at ignored=1 concurrently calling ignore MUST converge to 3 (silenced)!
    server.rows.set(ALICE, {
      version: 5,
      value: { ...EMPTY_SAFE_MONEY_PREFERENCE, silence: { ignored: { 'leave:BTC-PERP:no-stop': 1 } } },
    });
    const devA = makeDevice(server, ALICE, makeMemoryStorage(), clock);
    const devB = makeDevice(server, ALICE, makeMemoryStorage(), clock);
    await devA.refresh();
    await devB.refresh();
    server.onNextSet(async () => {
      devB.remote.store.silence.set({ ignored: { 'leave:BTC-PERP:no-stop': 2 } });
      await devB.remote.flush();
    });
    devA.remote.store.silence.set({ ignored: { 'leave:BTC-PERP:no-stop': 2 } });
    await devA.remote.flush();
    expect(server.getRow(ALICE).value?.silence.ignored['leave:BTC-PERP:no-stop']).toBe(3);

    // 4b. When silence is unread/offline, createLines suppresses non-forced non-unread lines while still allowing forced/unread!
    server.setOffline(true);
    await devA.refresh();
    const linesOffline = createLines({
      mode: () => 'test',
      account: makeStore({
        is: 'known',
        value: { equity: '5000', free: '5000', withdrawable: '5000', marginUsed: '0', openProfit: '0' },
        at: NOW,
      }),
      positions: makeStore({ is: 'known', value: [], at: NOW }),
      orders: makeStore({ is: 'known', value: [], at: NOW }),
      markets: makeStore({ is: 'known', value: [], at: NOW }),
      quotes: makeStore({ is: 'known', value: {}, at: NOW }),
      dangers: makeStore({ is: 'known', value: [], at: NOW }),
      silence: devA.remote.store.silence,
      dayOffered: devA.remote.store.dayOffered,
      speakers: [
        () => ({
          id: 'leave:BTC-PERP:no-stop',
          moment: 'leave',
          urgency: 'unprotected',
          words: 'BTC has no stop.',
          button: 'Add a stop',
          press: { open: 'stop', market: 'BTC-PERP' },
          stake: '500',
          until: null,
        }),
      ],
      on: true,
      now: () => NOW,
    });
    expect(linesOffline.lines.now.read()).toMatchObject({ is: 'known', value: null });

    // B2 + Blocker 2: Failed legacy migration SET backs off, caps retries, stays honestly unread (NEVER acts as if nothing were set),
    // protects deposits, and succeeds immediately on retry(); a malformed [null] bill row does not block carrying over a valid target!
    server.setOffline(false);
    server.setFailSets(true);
    const migClock = { now: NOW };
    const migStorage = makeMemoryStorage({
      [`intafaced.next.${BOB}:0xabc:hl:own.safe-money`]: JSON.stringify({ target: '4500', updatedAt: NOW - 1000, winHandledAt: null }),
      [`intafaced.next.${BOB}:0xabc:hl:own.upcoming-bills`]: JSON.stringify([null]),
    });
    server.rows.delete(BOB);
    const bobMig = makeDevice(server, BOB, migStorage, migClock);
    const bobPart = createSafeMoneyPart({
      mode: () => 'test',
      who,
      store: bobMig.remote.store,
      bills: bobMig.remote.bills,
      have,
      risked: () => null,
      venueMarkets: () => [],
      tradingWithdrawable: () => '5000',
      tradingStays: () => false,
      ways: makeStore<Known<readonly Way[]>>({ is: 'known', value: [], at: NOW }),
      moves: makeStore({ is: 'known', value: [], at: NOW }),
      leftRead: makeStore(true),
      explained: makeStore(true),
      trades: makeStore({ is: 'known', value: [], at: NOW }),
      platformFeeBps: () => '0',
      moneyPreview: (d) => ({ amount: d.amount === 'all' ? '500' : (d.amount as Dec) }),
      now: () => migClock.now,
    });
    const setsBeforeMig = server.setCalls;
    await bobMig.refresh();
    // Repeated reads immediately after failure must NOT trigger another SET inside the 60s backoff window,
    // and MUST stay unread so a $500 deposit is NEVER marked clear!
    for (let i = 0; i < 10; i += 1) {
      bobMig.remote.store.read();
      await bobMig.remote.flush();
    }
    expect(server.setCalls - setsBeforeMig).toBe(1);
    expect(bobMig.remote.store.read().is).toBe('unknown');
    expect(bobPart.checkMove({ do: 'move', asset: 'USDC', amount: '500', from: 'wallet', to: 'trading' })).toMatchObject({
      is: 'unknown',
      holdMs: SAFE_DIP_HOLD_MS,
    });
    // Even after advancing time past 3 backoff intervals with fresh server reads, migration caps at 3 attempts and stays unread.
    for (let step = 0; step < 6; step += 1) {
      migClock.now += 5 * 60_000;
      await bobMig.refresh();
      bobMig.remote.store.read();
      await bobMig.remote.flush();
    }
    expect(server.setCalls - setsBeforeMig).toBe(3);
    expect(bobMig.remote.store.read().is).toBe('unknown');
    // Once server recovers and retry() runs, carry-over succeeds immediately and $4,500 is known!
    server.setFailSets(false);
    bobMig.remote.retry();
    await bobMig.refresh();
    bobMig.remote.store.read();
    await bobMig.remote.flush();
    expect(bobMig.remote.store.read()).toMatchObject({ is: 'known', value: { target: '4500' } });

    // B4/B5: Order impact with unread safe money/bills and 0 other open positions produces honest unknown notice (not safe / not null)!
    const unreadImpactAcc = buildImpactAccount({
      account: { mode: 'standard', equity: '5000', crossAvailable: '5000', positions: [], orders: [], markets: [] } as never,
      venueMarkets: [
        {
          symbol: 'BTC-PERP',
          kind: 'perp',
          tickSize: '1',
          mark: { known: true, value: '100000' },
          takerFeeBps: { known: true, value: '5' },
          makerFeeBps: { known: true, value: '2' },
          funding: { known: true, value: { rate: '0', intervalSeconds: 3600 } },
          listedBy: { known: true, value: { kind: 'native' } },
          marginTiers: {
            known: true,
            value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025', maintenanceDeduction: '0' }],
          },
        } as never,
      ],
      tradingWithdrawable: '5000',
      safeOutsideCash: '2500',
      bills: [],
      safeMoneyTarget: null,
      safeMoneyUnread: true,
      draftBook: null,
      draftMarketId: 'BTC-PERP',
      now: NOW,
    });
    const rawImpact = assessDraftImpact(unreadImpactAcc, {
      symbol: 'BTC-PERP',
      side: 'long',
      kind: 'market',
      size: '0.01',
      leverage: 5,
      marginMode: 'cross',
    });
    expect(rawImpact.status).toBe('unknown');
    const notice = impactLine(
      {
        status: rawImpact.status,
        unknownReasons: rawImpact.unknownReasons,
        withdrawableBefore: rawImpact.withdrawableBefore,
        withdrawableAfter: rawImpact.withdrawableAfter,
        outsideCash: '2500',
        tradesInDanger: [],
        billsInDanger: [],
        smallestCut: rawImpact.smallestCut,
      },
      { base: 'BTC', hasContext: true, sized: true },
    );
    expect(notice).not.toBeNull();
    expect(notice?.sentence).toContain('your safe money and bills aren’t loaded yet');

    // B6: Unread/loading dayOffered suppresses the one-time daily limit offer so it never resurrects offline!
    const unreadDayLines = createLines({
      mode: () => 'test',
      account: makeStore({
        is: 'known',
        value: { equity: '10000', free: '10000', withdrawable: '10000', marginUsed: '0', openProfit: '0' },
        at: NOW,
      }),
      positions: makeStore({ is: 'known', value: [], at: NOW }),
      orders: makeStore({ is: 'known', value: [], at: NOW }),
      markets: makeStore({ is: 'known', value: [], at: NOW }),
      quotes: makeStore({ is: 'known', value: {}, at: NOW }),
      dangers: makeStore({ is: 'known', value: [], at: NOW }),
      rules: makeStore({
        is: 'known',
        at: NOW,
        value: {
          dayLoss: { now: null, coming: null },
          pause: { now: null, coming: null },
          count: { now: null, coming: null },
          done: null,
          today: { lost: '300', trades: null, until: NOW + DAY_MS },
          met: null,
        },
      }),
      silence: makeKept<Silence>({ is: 'known', value: { ignored: {} }, at: NOW }),
      dayOffered: makeKept<boolean>({ is: 'loading' }),
      on: true,
      now: () => NOW,
    });
    expect(unreadDayLines.lines.now.read()).toMatchObject({ is: 'known', value: null });

    // Blocker 3 + unread-visibility: Dropping silence three times MUST NOT resend the no-stop push,
    // and an unread safe-money notice MUST NOT be hidden behind a suppressed no-stop line!
    const flakySilence = makeKept<Silence>({ is: 'known', value: { ignored: {} }, at: NOW });
    const noticed = makeKept<NoticeMemory>({ is: 'known', value: EMPTY_NOTICE_MEMORY, at: NOW });
    const delivered: unknown[] = [];
    const noStopLine: Line = {
      id: 'leave:BTC-PERP:no-stop',
      moment: 'leave',
      urgency: 'unprotected',
      words: 'BTC has no stop.',
      button: 'Add a stop',
      press: { open: 'stop', market: 'BTC-PERP' },
      stake: '500',
      until: null,
    };
    const unreadSafeLine: Line = {
      id: 'start:safe-unread',
      moment: 'start',
      urgency: 'safe-money',
      words: 'Your safe money can’t be checked right now.',
      button: null,
      press: null,
      stake: '0',
      until: null,
      unread: true,
    };
    const pushLines = createLines({
      mode: () => 'test',
      account: makeStore({
        is: 'known',
        value: { equity: '5000', free: '5000', withdrawable: '5000', marginUsed: '0', openProfit: '0' },
        at: NOW,
      }),
      positions: makeStore({ is: 'known', value: [], at: NOW }),
      orders: makeStore({ is: 'known', value: [], at: NOW }),
      markets: makeStore({ is: 'known', value: [], at: NOW }),
      quotes: makeStore({ is: 'known', value: {}, at: NOW }),
      dangers: makeStore({ is: 'known', value: [], at: NOW }),
      silence: flakySilence,
      dayOffered: makeKept<boolean>({ is: 'known', value: true, at: NOW }),
      noticed,
      noticeWays: makeStore<Known<readonly AlertWay[]>>({
        is: 'known',
        value: [{ id: 'push', state: 'on', words: 'On' }],
        at: NOW,
      }),
      permission: () => 'granted',
      isHidden: () => true,
      deliver: (n) => {
        delivered.push(n);
        return true;
      },
      speakers: [() => noStopLine],
      extraLines: [makeStore<Known<Line | null>>({ is: 'known', value: unreadSafeLine, at: NOW })],
      on: true,
      now: () => NOW,
    });
    const stopPush = pushLines.start();
    expect(delivered).toHaveLength(1);
    for (let drop = 0; drop < 3; drop += 1) {
      flakySilence.setKnown({ is: 'unknown', why: 'offline' });
      // While silence is unread, suppressed no-stop MUST NOT hide the honest unread safe-money notice!
      expect(pushLines.lines.now.read()).toMatchObject({ is: 'known', value: { id: 'start:safe-unread', unread: true } });
      flakySilence.setKnown({ is: 'known', value: { ignored: {} }, at: NOW });
    }
    stopPush();
    expect(delivered).toHaveLength(1);
  });

  // Catches: a full memory in which a new trade can never be put away, because the store keeps the highest counts and drops its first.
  it('counts a new trade as put away though 200 keys are stored, and the oldest trade leaves for it', async () => {
    const server = makeFakeIdentityServer();
    const old = (at: number) => `leave:SOL-PERP:no-stop@${at}`;
    const ignored = Object.fromEntries([['win:2026-12-01', 1], ...Array.from({ length: 199 }, (_, i) => [old(i + 1), 3] as const)]);
    server.rows.set(ALICE, { version: 5, value: { ...EMPTY_SAFE_MONEY_PREFERENCE, silence: { ignored } } });
    const device = makeDevice(server, ALICE);
    await device.refresh();
    device.remote.store.silence.set({ ignored: { ...ignored, [old(NOW)]: 1 } });
    await device.remote.flush();
    const { [old(1)]: gone, ...rest } = ignored;
    expect(gone).toBe(3);
    expect(server.getRow(ALICE).value?.silence.ignored).toEqual({ ...rest, [old(NOW)]: 1 });
  });
});
