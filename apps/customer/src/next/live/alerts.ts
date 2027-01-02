/**
 * Price alerts. Our service keeps them and follows the price, also while no page is open, and it is the same list the rest of the app
 * shows. An order that waits is kept there too, but it is no alert: `waits` has those. Without an answer the list is read again before
 * anything is said about it.
 *
 * What somebody just asked for stands in the list at once, as `saving` or `leaving`, and never as one that watches: only our service's own answer makes
 * it that. One alert is changed by one question at a time, so that the last price somebody chose is the one that stays.
 */
import { compare, dec, ratio, str, sub, ZERO } from '../../data/decimal';
import type { AlertWay } from '../../features/notifications/screen/alert-ways';
import { canEdit, findDuplicate, settleFailure, settleUnknownCreate, type Refusal } from '../../features/notifications/screen/alerts-model';
import {
  canonicalPrice,
  listAlerts,
  setCategoryPref,
  setMute,
  type AlertCondition,
  type AlertEdit,
  type AlertIntent,
  type AlertList,
  type AlertQuota,
  type AlertTrigger,
  type PriceAlert,
} from '../../features/notifications/screen/notify-api';
import {
  createPriceAlert,
  createWatchAlert,
  deletePriceAlert,
  directionOfCondition,
  isCrossing,
  setPriceAlertActive,
  updatePriceAlert,
} from '../../features/notifications/screen/alert-calls';
import { channelState } from '../../features/notifications/screen/prefs';
import type { DevicePermission } from '../../features/notifications/screen/push-device';
import { nearestStep } from '../../features/trade/screen/futures/ticket-size';
import { behindSince } from '../../features/trade/screen/perps/wait-rows';
import type { ApiClient, ApiResult } from '../../shared/api';
import { sameValue } from '../base/known';
import type { Known, Live, Market, MarketId, Quote, Refused } from '../plug';
import type { Alert, AlertAsk, AlertLook, Alerts, Done, MarketsPart, Way } from '../plug/markets';
import { clock } from './orders/words';
import { has, live, map, type Answer, type Get, type Store } from './store';

export interface AlertsDeps {
  readonly api: () => ApiClient;
  readonly userId: Store<string | null>;
  /** Everything the service watches for this person, and whether it can read a price at all. */
  readonly kept: Store<Answer<AlertList>>;
  /** What rang, with the price it saw. Only asked for when something did. */
  readonly rang: Store<Answer<readonly AlertTrigger[]>>;
  readonly quota: Store<Answer<AlertQuota>>;
  readonly ways: Store<Answer<readonly AlertWay[]>>;
  /** The last list that came, also when it says what the one before said. It ends the doubt about what nobody answered. */
  readonly newest?: Live<AlertList | null>;
  /** Asks for the list, or for the ways out, again, now. */
  readonly again: (what: 'alerts' | 'ways') => void;
  readonly markets: Live<readonly Market[]>;
  readonly quote: (market: MarketId) => Live<Quote>;
  /** Goes on reading both lists of this person while the page is hidden, until the answer is called. */
  readonly unseen?: (user: string) => () => void;
  /** Whether this browser lets us show a message while the app is closed. */
  readonly permission: () => DevicePermission;
}

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
const DAY_MS = 86_400_000;
const no = (what: string, words: string): Refused => ({ refused: `next.alert_${what}`, words });
const valueOf = <T>(one: Known<T> | Answer<T>): T | null => ('value' in one ? one.value : null);

const NOT_BOTH = 'This one follows its condition and not one price. Change the condition.';
const SIGN_IN = no('sign_in', 'Sign in first. An alert is kept with your account.');
const GONE = no('gone', 'That alert is gone.');
const SAID: Readonly<Partial<Record<Refusal, Refused>>> = {
  signedOut: SIGN_IN,
  accountChanged: SIGN_IN,
  notFound: GONE,
  quotaReached: no('many', 'You have as many alerts as you may have. Remove one first.'),
  quotaOff: no('off', 'Price alerts are switched off here.'),
  notOn: no('off', 'Price alerts are switched off here.'),
  repeatOff: no('once', 'An alert rings once here.'),
  repeatRejected: no('once', 'An alert rings once here.'),
  optionNotOn: no('option', 'A note or a last day can’t be kept with an alert here.'),
  expiryRejected: no('until', 'Its last day has to be ahead, and not further than our service watches.'),
  textRejected: no('note', 'That note is too long, or has a word in { } that means nothing to us.'),
  tooMany: no('fast', 'That was too much at once. Wait a minute.'),
  notEditable: no('over', 'This one can’t be changed any more. Set a new one.'),
};
const saidBy = (failure: Failed): Refused | null => {
  const settled = settleFailure(failure);
  if (settled.kind === 'unknown') return null;
  return SAID[settled.refusal] ?? no('refused', 'Our service didn’t take it, so nothing changed. Try again in a moment.');
};
const UNSURE = no('unanswered', 'No response, and the list can’t be read. Check your alerts before you try again.');
const LOST = no('unanswered', 'No response. Nothing has changed. Try again.');
const OTHER = no('sign_in', 'Another account is open now. Open this alert in its own account.');
const COMING = no('saving', 'This alert is still being saved. Try again in a moment.');
const GOING = no('leaving', 'This alert is being taken away.');
const FAILED = no('failed', 'That went wrong. Look at your alerts before you try again.');

/** An order that waits and an alert on our own old markets aren't alerts of a market here. */
type Row = PriceAlert & { market: Extract<NonNullable<PriceAlert['market']>, { kind: 'venue' }> };
const isAlert = (row: PriceAlert): row is Row =>
  (row.kind === 'price' || (row.kind === 'watch' && !!row.watch)) &&
  !row.wait &&
  row.market?.kind === 'venue' &&
  row.status !== 'cancelled';
const alertsOf = (rows: readonly PriceAlert[]): Row[] => rows.filter(isAlert);

const conditionOf = (row: Pick<PriceAlert, 'condition' | 'direction'>): AlertCondition =>
  row.condition ?? (row.direction === 'above' ? 'greater_than' : 'less_than');
const conditionFor = (way: Alert['way'], again: boolean): AlertCondition =>
  again ? (way === 'up' ? 'crossing_up' : 'crossing_down') : way === 'up' ? 'greater_than' : 'less_than';
const noteOf = (note: string | null | undefined): string | null => note?.trim() || null;

/** What somebody asked for and nobody has answered yet, and how it stands until then. `made`: the alert in a list, when it is one that is being made. */
interface Open {
  readonly user: string;
  readonly row: Row;
  readonly state: 'saving' | 'leaving' | 'unsure';
  readonly made?: (rows: readonly PriceAlert[]) => PriceAlert | null;
}
/** What our service said about one alert, until a list comes that was asked for later. Null: it is gone. `over`: the list that was there then. */
interface Said {
  readonly user: string;
  readonly row: PriceAlert | null;
  readonly over: AlertList | null;
}
interface Mine {
  readonly open: ReadonlyMap<string, Open>;
  readonly said: ReadonlyMap<string, Said>;
}
type Change = Partial<Omit<AlertAsk, 'market'>>;
type Tell = (answer: Alert | Refused) => void;
/** The changes of one alert: one is with our service, and what was chosen since then goes after it, as one. */
interface Turn {
  over: Promise<void>;
  next: { what: Change; tell: Tell[] } | null;
}
type Outcome<T> = { ok: T } | { rows: readonly PriceAlert[] } | { refused: Refused } | { nothing: 'unsure' | 'other account' };

const having = <T>(all: ReadonlyMap<string, T>, id: string, one: T | null): ReadonlyMap<string, T> => {
  const next = new Map(all);
  if (one === null) next.delete(id);
  else next.set(id, one);
  return next;
};

export function createAlerts({ api, userId, kept, rang, quota, ways, newest, again, markets, quote, unseen }: AlertsDeps) {
  const peek: Get = (one) => one.read();

  let ours: Mine = { open: new Map(), said: new Map() };
  const hearing = new Set<() => void>();
  const own: Store<Mine> = {
    read: () => ours,
    watch(onChange) {
      const tell = () => onChange();
      hearing.add(tell);
      return () => void hearing.delete(tell);
    },
  };
  const listNow = () => valueOf(kept.read());
  function put(id: string, what: { open?: Open | null; said?: Said | null }) {
    ours = {
      open: what.open === undefined ? ours.open : having(ours.open, id, what.open),
      // One that a newer list has overtaken says nothing any more.
      said:
        what.said === undefined ? ours.said : having(new Map([...ours.said].filter(([, one]) => one.over === listNow())), id, what.said),
    };
    for (const tell of hearing) tell();
  }
  /** The list with what our service said since it was read. */
  function toldRows(get: Get): readonly PriceAlert[] {
    const all = valueOf(get(kept));
    const user = get(userId);
    const rows: PriceAlert[] = [...(all?.items ?? [])];
    for (const [id, one] of get(own).said) {
      if (one.user !== user || one.over !== all) continue;
      const at = rows.findIndex((row) => row.id === id);
      if (at >= 0) rows.splice(at, 1, ...(one.row ? [one.row] : []));
      else if (one.row) rows.push(one.row);
    }
    return rows;
  }

  /** The way it rings from here. One that rings whichever way the price crosses it follows the price of now. */
  function wayOf(get: Get, row: Row): Alert['way'] {
    if (row.watch) return row.watch.way === 'below' ? 'down' : 'up';
    const now = conditionOf(row) === 'crossing' ? valueOf(get(quote(row.market.symbol))) : null;
    if (now) return compare(dec(row.targetPrice) ?? ZERO, dec(now.mark) ?? ZERO) >= 0 ? 'up' : 'down';
    return row.direction === 'above' ? 'up' : 'down';
  }

  /** What keeps an alert that is on from ringing. */
  function blindBy(get: Get, row: Row, dark: boolean): string | null {
    if (valueOf(get(markets))?.some((one) => one.id === row.market.symbol) === false)
      return 'This market isn’t listed any more, so it can’t ring.';
    if (dark) return 'Nobody can read the price right now, so it can’t ring.';
    const since = behindSince(row, Date.now());
    return since && `Nobody has ${row.watch ? 'been able to work it out' : 'looked at the price'} since ${clock(since)}, so it can’t ring.`;
  }

  function shown(get: Get, row: Row, dark: boolean, open?: Open['state'], fresh = false): Alert {
    const blind = !open && row.status === 'active' ? blindBy(get, row, dark) : null;
    const state = {
      active: 'watching',
      fired: 'rang',
      stopped: row.stopReason === 'burst' ? 'stopped' : 'paused',
      expired: 'ended',
      cancelled: 'ended',
    } as const;
    const last = row.lastFiredAt ?? row.firedAt;
    const log = last === null ? null : get(rang);
    const ring = log && valueOf(log)?.find((one) => one.alertId === row.id);
    const doubt = open === 'unsure' ? 'No response, so it isn’t confirmed whether this was saved.' : open ? null : undefined;
    const why =
      doubt !== undefined
        ? doubt
        : (blind ??
          (row.stopReason === 'burst' && row.status === 'stopped' ? 'It rang too often in a short time, so it was paused.' : null) ??
          (row.extras?.length ? 'It rings only while its other price holds too.' : null) ??
          (last !== null && log && !ring && !('missing' in log && log.missing === 'loading')
            ? `It rang at ${clock(last)}. The price it saw isn’t kept any more.`
            : null));
    return {
      id: row.id,
      market: row.market.symbol,
      price: canonicalPrice(row.targetPrice),
      ...(row.watch ? { on: { watch: row.watch, says: row.says ?? 'Your condition' } } : {}),
      way: wayOf(get, row),
      note: noteOf(row.message) ?? noteOf(row.name),
      again: row.frequency === 'every_crossing',
      until: row.expiresAt ? Date.parse(row.expiresAt) : null,
      state: open ?? (blind ? 'blind' : state[row.status]),
      ...(fresh ? { fresh } : {}),
      why,
      rang: ring ? { at: Date.parse(ring.firedAt), price: ring.markPrice } : null,
    };
  }
  const isDark = (list: AlertList) => list.evaluation.markSource === 'dark';

  /** Every alert as it is shown: what our service said, and over it what it hasn't answered yet. */
  function standing(get: Get): { row: Row; state?: Open['state']; fresh?: true }[] {
    const user = get(userId);
    const rows = toldRows(get);
    const open = [...get(own).open].filter(([, one]) => one.user === user);
    // One that is being made can be in the list before its own answer is here.
    const early = new Set(open.flatMap(([, one]) => one.made?.(rows)?.id ?? []));
    const byId = new Map(open);
    return [
      ...open.flatMap(([, { row, state, made }]) => (made ? [{ row, state, fresh: true as const }] : [])),
      ...alertsOf(rows).flatMap((row) => {
        if (early.has(row.id)) return [];
        const one = byId.get(row.id);
        return [one ? { row: one.row, state: one.state } : { row }];
      }),
    ];
  }

  const list = live<Alerts>(
    (get) => get(userId) ?? 'visitor',
    (get) => {
      if (get(userId) === null) return { missing: 'unread', why: 'Sign in to see your alerts.' };
      const limits = valueOf(get(quota));
      return map(get(kept), (all) => ({
        list: standing(get)
          .sort((a, b) => Date.parse(b.row.createdAt) - Date.parse(a.row.createdAt))
          .map(({ row, state, fresh }) => shown(get, row, isDark(all), state, fresh)),
        watched: 'always',
        room: limits && limits.max !== null ? Math.max(0, limits.max - limits.used) : null,
      }));
    },
  );
  /** Without what nobody has answered: that is no alert yet. */
  const rowsNow = () => toldRows(peek);

  /** What our service allows. Its own answer decides: this only says it before somebody presses. */
  function allowed({ again: repeats, until, note }: Pick<AlertAsk, 'again' | 'until' | 'note'>): string | null {
    const limits = valueOf(quota.read())?.limits;
    if (until != null && until <= Date.now()) return 'Choose a day that is still ahead.';
    if (!limits) return null;
    if (repeats && !limits.frequencies.includes('every_crossing')) return SAID.repeatOff!.words;
    if (until != null && limits.expiryDays === null) return 'An alert has no last day here.';
    if (until != null && limits.expiryDays !== null && until > Date.now() + limits.expiryDays * DAY_MS)
      return `An alert is watched for ${limits.expiryDays} days at most.`;
    const text = noteOf(note);
    if (text && limits.textLength === null) return 'An alert has no note here.';
    if (text && limits.textLength !== null && text.length > limits.textLength) return `A note has at most ${limits.textLength} letters.`;
    return null;
  }

  type Look = AlertLook & { readonly price: string | null };
  /** `self`: the alert that gets this price, which doesn't stand in its own way. */
  function lookAt(ask: AlertAsk, self?: string): Look {
    const not = (problem: string): Look => ({ way: null, away: null, problem, price: null });
    const all = valueOf(markets.read());
    const market = all?.find((one) => one.id === ask.market);
    if (!market) return not(all ? 'Choose a market that is listed.' : 'The markets can’t be read right now.');
    const standsBeside = (intent: AlertIntent): string | null => {
      const same = findDuplicate(
        rowsNow().filter((row) => row.id !== self),
        intent,
      );
      if (same) return 'You have this alert already.';
      return self === undefined && valueOf(list.read())?.room === 0 ? SAID.quotaReached!.words : null;
    };
    if (ask.on) {
      const price = valueOf(quote(ask.market).read())?.mark ?? null;
      if (price === null) return not('There is no fresh price here, so nothing can be watched right now.');
      const way = ask.on.watch.way === 'below' ? 'down' : 'up';
      return { way, away: null, problem: allowed(ask) ?? standsBeside(intentOf({ ...ask, price }, way)), price };
    }
    const wanted = dec(ask.price);
    if (wanted === null || wanted <= ZERO) return not('Enter a price above zero.');
    const now = quote(ask.market).read();
    const mark = now.is === 'known' ? dec(now.value.mark) : null;
    if (mark === null || mark <= ZERO) return not('There is no fresh price, so nobody can say from which side it comes.');
    const price = nearestStep(str(wanted), market.priceStep(str(wanted)), 'near');
    const [at, gap] = [dec(price)!, sub(dec(price)!, mark)];
    if (at === mark) return not('The price is there now.');
    const way = gap > ZERO ? 'up' : 'down';
    const away = str(ratio(gap > ZERO ? gap : -gap, mark)!);
    return { way, away, problem: allowed(ask) ?? standsBeside(intentOf({ ...ask, price }, way)), price };
  }
  function intentOf({ market, price, on, note, again: repeats = false, until }: AlertAsk, way: Alert['way']): AlertIntent {
    const text = noteOf(note);
    const condition = conditionFor(way, repeats);
    return {
      marketId: market,
      venue: true,
      direction: directionOfCondition(condition),
      condition,
      targetPrice: price,
      ...(text ? { message: text } : {}),
      ...(until != null ? { expiresAt: new Date(until).toISOString() } : {}),
      ...(repeats ? { frequency: 'every_crossing' as const } : {}),
      ...(on ? { watch: on.watch } : {}),
    };
  }

  /** An alert as the service answered it, as a screen gets it. */
  function saved(row: PriceAlert): Alert | Refused {
    const now = valueOf(kept.read());
    return isAlert(row) ? shown(peek, row, now !== null && isDark(now)) : GONE;
  }

  /** One question to our service. Without an answer the list says what became of it. An answer for an account that was left is for nobody. */
  async function outcomeOf<T>(user: string, asked: Promise<ApiResult<T>>): Promise<Outcome<T>> {
    const answer = await asked;
    if (userId.read() !== user) return { nothing: 'other account' };
    if (answer.ok) return { ok: answer.data };
    const why = saidBy(answer);
    if (why) return { refused: why };
    const now = await listAlerts(api());
    if (userId.read() !== user) return { nothing: 'other account' };
    return now.ok ? { rows: now.data.items } : { nothing: 'unsure' };
  }
  const saidNow = (user: string, row: PriceAlert | null): Said => ({ user, row, over: listNow() });

  // What nobody answered is settled by the next list that comes.
  newest?.watch(() => {
    const all = valueOf(newest.read());
    const user = userId.read();
    if (!all || user === null) return;
    for (const [id, { user: whose, state, made }] of ours.open) {
      if (whose !== user || state !== 'unsure') continue;
      const row = made ? made(all.items) : (all.items.find((one) => one.id === id) ?? null);
      put(id, { open: null });
      if (row || !made) put(row?.id ?? id, { said: saidNow(user, row) });
    }
  });

  let made = 0;
  const making = new Map<string, Promise<Alert | Refused>>();
  async function make(asked: AlertAsk): Promise<Alert | Refused> {
    const user = userId.read();
    if (user === null) return SIGN_IN;
    const { way, price, problem } = lookAt(asked);
    if (problem !== null || way === null || price === null) return no('not_possible', problem ?? 'That can’t be watched.');
    const intent = intentOf({ ...asked, price }, way);
    // Two presses are one alert.
    const name = JSON.stringify([user, intent]);
    const now = making.get(name);
    if (now) return now;
    const going = makeOne(user, intent, asked.on?.says).finally(() => making.delete(name));
    making.set(name, going);
    return going;
  }
  async function makeOne(user: string, intent: AlertIntent, says?: string): Promise<Alert | Refused> {
    const before = new Set(rowsNow().map((row) => row.id));
    const mineIn = (rows: readonly PriceAlert[]) => settleUnknownCreate(before, intent, rows);
    const id = `saving:${(made += 1)}`;
    const open: Open = { user, row: { ...rowOf(id, user, intent), ...(says ? { says } : {}) }, state: 'saving', made: mineIn };
    put(id, { open });
    try {
      const { watch } = intent;
      const answer = await outcomeOf<{ alert: PriceAlert }>(
        user,
        watch ? createWatchAlert(api(), { ...intent, watch }, user) : createPriceAlert(api(), intent, user),
      );
      if ('nothing' in answer) {
        put(id, { open: answer.nothing === 'unsure' ? { ...open, state: 'unsure' } : null });
        return answer.nothing === 'unsure' ? UNSURE : OTHER;
      }
      const row = 'ok' in answer ? answer.ok.alert : 'rows' in answer ? mineIn(answer.rows) : null;
      // The new one first, or it would be nowhere for a moment.
      if (row) put(row.id, { said: saidNow(user, row) });
      put(id, { open: null });
      return row ? saved(row) : 'refused' in answer ? answer.refused : LOST;
    } catch (error) {
      put(id, { open: { ...open, state: 'unsure' } });
      throw error;
    } finally {
      if (userId.read() === user) again('alerts');
    }
  }
  /** One that is being made, as a row of the list. */
  const rowOf = (id: string, user: string, intent: AlertIntent): Row => ({
    id,
    userId: user,
    marketId: intent.marketId,
    market: { kind: 'venue', symbol: intent.marketId },
    kind: intent.watch ? 'watch' : 'price',
    ...(intent.watch ? { watch: intent.watch } : {}),
    direction: intent.direction,
    condition: intent.condition,
    targetPrice: intent.targetPrice,
    status: 'active',
    firedAt: null,
    createdAt: new Date().toISOString(),
    message: intent.message ?? null,
    expiresAt: intent.expiresAt ?? null,
    frequency: intent.frequency ?? 'once',
  });

  /** The alert as the service has it now, or why it can't be changed. */
  function mine(id: string): Row | Refused {
    if (!has(kept.read())) return no('unread', 'Your alerts can’t be read right now.');
    return alertsOf(rowsNow()).find((one) => one.id === id) ?? GONE;
  }

  /** What this change asks of the alert as it stands, or why that can't be. */
  function editOf(row: Row, what: Change): AlertEdit | Refused {
    if (row.watch ? what.price !== undefined && !what.on : what.on) return no('not_possible', NOT_BOTH);
    const over = !canEdit(row);
    // The service turns one that is over on again with whatever is changed: that is only done when somebody asks for it, with a price.
    if (over && what.price === undefined && !what.on)
      return no('over', 'It rang, or its time is over. Give it another price to turn it on again.');
    const repeats = what.again ?? row.frequency === 'every_crossing';
    const until = what.until !== undefined ? what.until : row.expiresAt ? Date.parse(row.expiresAt) : null;
    const edit: AlertEdit = {};
    if (what.on) {
      if (!row.watch || !sameValue(row.watch, what.on.watch) || over) edit.watch = what.on.watch;
      const why = allowed({ again: what.again, until: what.until, note: what.note });
      if (why) return no('not_possible', why);
      if (over && what.until === undefined && until !== null && until <= Date.now()) edit.expiresAt = null;
    } else if (what.price !== undefined) {
      const at = lookAt(
        {
          market: row.market.symbol,
          price: what.price,
          again: repeats,
          note: what.note ?? null,
          until: over && what.until === undefined ? null : until,
        },
        row.id,
      );
      if (at.problem !== null || at.way === null || at.price === null) return no('not_possible', at.problem ?? 'That can’t be watched.');
      edit.targetPrice = at.price;
      // The side it comes from follows the price of now, or it would ring at once. One that rings both ways keeps doing so.
      edit.condition = conditionOf(row) === 'crossing' && what.again !== false ? 'crossing' : conditionFor(at.way, repeats);
      if (over && what.until === undefined && until !== null && until <= Date.now()) edit.expiresAt = null;
    } else {
      const why = allowed({ again: what.again, until: what.until, note: what.note });
      if (why) return no('not_possible', why);
      if (!row.watch && what.again !== undefined && !(repeats && isCrossing(conditionOf(row))))
        edit.condition = conditionFor(row.direction === 'above' ? 'up' : 'down', repeats);
    }
    if (what.again !== undefined) edit.frequency = repeats ? 'every_crossing' : 'once';
    if (what.note !== undefined) edit.message = noteOf(what.note);
    if (what.until !== undefined) edit.expiresAt = what.until === null ? null : new Date(what.until).toISOString();
    return edit;
  }
  const edited = (row: Row, edit: AlertEdit): Row => ({
    ...row,
    ...edit,
    ...(edit.condition && edit.condition !== 'crossing' ? { direction: directionOfCondition(edit.condition) } : {}),
    ...(canEdit(row) ? {} : { status: 'active' as const }),
  });
  /** The alert in a list, when the change was made there. */
  function editedIn(rows: readonly PriceAlert[], row: Row, edit: AlertEdit): PriceAlert | null {
    const now = rows.find((one) => one.id === row.id);
    const same =
      now &&
      now.status === (canEdit(row) ? row.status : 'active') &&
      (edit.targetPrice === undefined || canonicalPrice(now.targetPrice) === canonicalPrice(edit.targetPrice)) &&
      (edit.condition === undefined || conditionOf(now) === edit.condition) &&
      (edit.watch === undefined || sameValue(now.watch, edit.watch)) &&
      (edit.message === undefined || (now.message ?? null) === edit.message) &&
      (edit.expiresAt === undefined ||
        (now.expiresAt ? Date.parse(now.expiresAt) : null) === (edit.expiresAt ? Date.parse(edit.expiresAt) : null));
    return same ? now : null;
  }

  const turns = new Map<string, Turn>();
  const keyOf = (user: string, id: string) => JSON.stringify([user, id]);
  function change(id: string, what: Change): Promise<Alert | Refused> {
    const user = userId.read();
    if (user === null) return Promise.resolve(SIGN_IN);
    const open = ours.open.get(id);
    if (open?.user === user && open.made) return Promise.resolve(open.state === 'unsure' ? UNSURE : COMING);
    if (leaving.has(keyOf(user, id))) return Promise.resolve(GOING);
    const told = mine(id);
    const row = open?.user === user && !('refused' in told) ? open.row : told;
    if ('refused' in row) return Promise.resolve(row);
    const edit = editOf(row, what);
    if ('refused' in edit) return Promise.resolve(edit);
    if (Object.keys(edit).length === 0) return Promise.resolve(saved(row));
    put(id, { open: { user, row: edited(row, edit), state: 'saving' } });
    return new Promise((tell, fail) => {
      const turn = turns.get(keyOf(user, id));
      if (turn) turn.next = { what: { ...turn.next?.what, ...what }, tell: [...(turn.next?.tell ?? []), tell] };
      else {
        const first: Turn = { over: Promise.resolve(), next: { what, tell: [tell] } };
        turns.set(keyOf(user, id), first);
        first.over = changeInTurn(user, id, first).catch(fail);
      }
    });
  }
  async function changeInTurn(user: string, id: string, turn: Turn): Promise<void> {
    const key = keyOf(user, id);
    // Somebody can choose again while an answer is on its way.
    const taken = (): Turn['next'] => {
      const { next } = turn;
      turn.next = null;
      return next;
    };
    const later = (): Turn['next'] => turn.next;
    let unsure = false;
    try {
      for (let one = taken(); one; one = taken()) {
        const { what, tell } = one;
        const { answer, sure } = await changeOne(user, id, what);
        if (sure !== undefined) unsure = !sure;
        // Whatever was asked before now is older than this answer.
        if (userId.read() === user) again('alerts');
        const next = later();
        if (next) stand(user, id, next.what);
        // What was chosen since then asks for all of this again, so its answer is the answer to both.
        if (next && Object.keys(what).every((part) => part in next.what)) next.tell.push(...tell);
        else for (const say of tell) say(answer);
      }
    } finally {
      turns.delete(key);
      const open = ours.open.get(id);
      if (open?.user === user && !leaving.has(key)) put(id, { open: unsure ? { ...open, state: 'unsure' } : null });
    }
  }
  /** Shows what still waits for its turn over what our service has said by now: nothing of what it refused stays. */
  function stand(user: string, id: string, what: Change) {
    const row = userId.read() === user ? mine(id) : OTHER;
    const edit = 'refused' in row ? row : editOf(row, what);
    if (!('refused' in row) && !('refused' in edit)) put(id, { open: { user, row: edited(row, edit), state: 'saving' } });
  }
  /** Sends one change of the alert as our service has it now. `sure`: whether anybody knows now how it stands. Absent: nothing new was learnt. */
  async function changeOne(user: string, id: string, what: Change): Promise<{ answer: Alert | Refused; sure?: boolean }> {
    // What somebody chose in an account they have left since is never sent for the one that is open now.
    if (userId.read() !== user) return { answer: OTHER };
    const row = mine(id);
    if ('refused' in row) return { answer: row };
    const edit = editOf(row, what);
    if ('refused' in edit) return { answer: edit };
    if (Object.keys(edit).length === 0) return { answer: saved(row) };
    let answer: Outcome<{ alert: PriceAlert }>;
    try {
      answer = await outcomeOf(user, updatePriceAlert(api(), id, edit, user));
    } catch {
      return { answer: FAILED, sure: false };
    }
    if ('nothing' in answer) return answer.nothing === 'unsure' ? { answer: UNSURE, sure: false } : { answer: OTHER };
    if ('refused' in answer) {
      if (answer.refused === GONE) put(id, { said: saidNow(user, null) });
      return { answer: answer.refused };
    }
    if ('ok' in answer) {
      put(id, { said: saidNow(user, answer.ok.alert) });
      return { answer: saved(answer.ok.alert), sure: true };
    }
    put(id, { said: saidNow(user, answer.rows.find((one) => one.id === id) ?? null) });
    const now = editedIn(answer.rows, row, edit);
    return { answer: now ? saved(now) : LOST, sure: true };
  }

  async function pause(id: string, paused: boolean): Promise<Done> {
    const user = userId.read();
    if (user === null) return SIGN_IN;
    if (ours.open.get(id)?.made) return COMING;
    const done = ({ status }: Pick<PriceAlert, 'status'>): Done =>
      status === (paused ? 'stopped' : 'active')
        ? { done: true }
        : no('over', paused ? 'It can’t be paused now.' : 'Its time is over. Set a new one.');
    const answer = await outcomeOf(user, setPriceAlertActive(api(), id, !paused, user));
    if ('nothing' in answer && answer.nothing === 'other account') return OTHER;
    if (!('refused' in answer) || answer.refused === GONE) again('alerts');
    if ('nothing' in answer) return UNSURE;
    if ('refused' in answer) return answer.refused;
    if ('ok' in answer) {
      put(id, { said: saidNow(user, answer.ok.alert) });
      return done(answer.ok.alert);
    }
    const now = answer.rows.find((one) => one.id === id);
    return now && now.status === (paused ? 'stopped' : 'active') ? { done: true } : LOST;
  }

  const leaving = new Map<string, Promise<Done>>();
  function remove(id: string): Promise<Done> {
    const user = userId.read();
    if (user === null) return Promise.resolve(SIGN_IN);
    const open = ours.open.get(id);
    if (open?.user === user && open.made) return Promise.resolve(open.state === 'unsure' ? UNSURE : COMING);
    const key = keyOf(user, id);
    const now = leaving.get(key);
    if (now) return now;
    const going = removeOne(user, id).finally(() => leaving.delete(key));
    leaving.set(key, going);
    return going;
  }
  async function removeOne(user: string, id: string): Promise<Done> {
    const now = mine(id);
    const open = ours.open.get(id);
    const row = open?.user === user ? open.row : 'refused' in now ? null : now;
    const stands = (state: Open['state'] | null) => put(id, { open: row && state ? { user, row, state } : null });
    stands('leaving');
    // What was chosen for it and not sent yet isn't wanted any more. What was sent is answered first, or it could arrive after this.
    const turn = turns.get(keyOf(user, id));
    if (turn) {
      for (const tell of turn.next?.tell ?? []) tell(GOING);
      turn.next = null;
      await turn.over;
      if (userId.read() !== user) {
        stands(null);
        return OTHER;
      }
    }
    let answer: Outcome<{ deleted: boolean }>;
    try {
      answer = await outcomeOf(user, deletePriceAlert(api(), id));
    } catch (error) {
      stands('unsure');
      again('alerts');
      throw error;
    }
    if ('nothing' in answer) {
      stands(answer.nothing === 'unsure' ? 'unsure' : null);
      if (answer.nothing === 'other account') return OTHER;
      again('alerts');
      return UNSURE;
    }
    // One that is gone already is gone, which is what was asked.
    const gone = 'ok' in answer || ('refused' in answer ? answer.refused === GONE : !answer.rows.some((one) => one.id === id));
    if (gone) put(id, { said: saidNow(user, null) });
    stands(null);
    if (gone || 'rows' in answer) again('alerts');
    return gone ? { done: true } : 'refused' in answer ? answer.refused : LOST;
  }

  // ---------------------------------------------------------------- how it reaches a person

  const HERE: Way = { id: 'here', state: 'on', words: 'In the app, on every page.' };
  function stateOf({ channel, facts, wanted }: AlertWay): Way | null {
    if (channel === 'sms') return null;
    const is = (state: Way['state'], words: string): Way => ({ id: channel, state, words });
    const now = channelState(channel, facts);
    if (channel === 'push') {
      if (now === 'platformOff') return null;
      if (now === 'noTarget' || now === 'unverified') return is('ask', 'Allow alerts on this device under “Notifications” first.');
      return now === 'on' && wanted ? is('on', 'On your device, also with the app closed.') : is('off', 'Not on your device.');
    }
    if (now === 'platformOff') return is('down', 'We can’t send mail right now.');
    if (now === 'noTarget' || now === 'unverified') return is('ask', 'Confirm your email address in your settings first.');
    return now === 'on' && wanted ? is('on', 'By email.') : is('off', 'Not by email.');
  }
  const waysOut = live<readonly Way[]>(
    (get) => get(userId) ?? 'visitor',
    (get) =>
      get(userId) === null
        ? { missing: 'unread', why: 'Sign in to see how an alert reaches you.' }
        : map(get(ways), (all) => [HERE, ...all.flatMap((one) => stateOf(one) ?? [])]),
  );
  async function turn(id: Way['id'], on: boolean): Promise<Done> {
    if (userId.read() === null) return SIGN_IN;
    if (id === 'here') return on ? { done: true } : no('here', 'The app itself always tells you.');
    const now = valueOf(waysOut.read())?.find((one) => one.id === id);
    if (!now) return no('unread', 'We can’t read how alerts reach you right now.');
    if (now.state === 'down' || (now.state === 'ask' && on)) return no('way', now.words);
    const facts = valueOf(ways.read())?.find((one) => one.channel === id)?.facts;
    // Muted silences everything that goes out this way, so it has to end first. Switching off only ends the price alerts.
    const loud = on && facts?.muted ? await setMute(api(), id, false) : null;
    const answer = loud && !loud.ok ? loud : await setCategoryPref(api(), { category: 'price_alerts', channel: id, enabled: on });
    again('ways');
    if (!answer.ok) return saidBy(answer) ?? no('unanswered', 'No response. Check it before you try again.');
    const row = 'rows' in answer.data ? answer.data.rows.find((one) => one.category === 'price_alerts' && one.channel === id) : null;
    return row?.enabled === on ? { done: true } : no('kept', 'That can’t be changed here.');
  }

  const alerts: MarketsPart['alerts'] = {
    read: list.read,
    watch: list.watch,
    look(ask) {
      const { way, away, problem } = lookAt(ask);
      return { way, away, problem };
    },
    make: (ask) => make(structuredClone(ask)).catch(() => FAILED),
    change: (id, what) => change(id, structuredClone(what)).catch(() => FAILED),
    pause: (id, paused) => pause(id, paused).catch(() => FAILED),
    remove: (id) => remove(id).catch(() => FAILED),
    ways: waysOut,
    listens() {
      let user: string | null = null;
      let end: (() => void) | undefined;
      const look = () => {
        const now = userId.read();
        if (now === user) return;
        end?.();
        user = now;
        end = now === null ? undefined : unseen?.(now);
      };
      look();
      const off = userId.watch(look);
      return () => {
        off();
        end?.();
        end = undefined;
      };
    },
    turn: (way, on) => turn(way, on).catch(() => FAILED),
  };
  return alerts;
}
