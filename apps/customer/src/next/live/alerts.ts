/**
 * Price alerts. Our service keeps them and follows the price, also while no page is open, and it is the same list the rest of the app
 * shows. An order that waits is kept there too, but it is no alert: `waits` has those. Without an answer the list is read again before
 * anything is said about it.
 */
import { compare, dec, ratio, str, sub, ZERO } from '../../data/decimal';
import type { AlertWay } from '../../features/notifications/screen/alert-ways';
import { canEdit, findDuplicate, settleFailure, settleUnknownCreate, type Refusal } from '../../features/notifications/screen/alerts-model';
import {
  canonicalPrice,
  createPriceAlert,
  deletePriceAlert,
  directionOfCondition,
  isCrossing,
  listAlerts,
  setCategoryPref,
  setMute,
  setPriceAlertActive,
  updatePriceAlert,
  type AlertCondition,
  type AlertEdit,
  type AlertIntent,
  type AlertList,
  type AlertQuota,
  type AlertTrigger,
  type PriceAlert,
} from '../../features/notifications/screen/notify-api';
import { channelState } from '../../features/notifications/screen/prefs';
import type { DevicePermission } from '../../features/notifications/screen/push-device';
import { nearestStep } from '../../features/trade/screen/futures/ticket-size';
import { behindSince } from '../../features/trade/screen/perps/wait-rows';
import type { ApiClient, ApiResult } from '../../shared/api';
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
  /** Asks for the list, or for the ways out, again, now. */
  readonly again: (what: 'alerts' | 'ways') => void;
  readonly markets: Live<readonly Market[]>;
  readonly quote: (market: MarketId) => Live<Quote>;
  /** Whether this browser lets us show a message while the app is closed. */
  readonly permission: () => DevicePermission;
}

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
const DAY_MS = 86_400_000;
const no = (what: string, words: string): Refused => ({ refused: `next.alert_${what}`, words });
const valueOf = <T>(one: Known<T> | Answer<T>): T | null => ('value' in one ? one.value : null);

const ONLY_PRICES = 'An alert listens to a price here, and to nothing else.';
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
const UNSURE = no('unanswered', 'No answer came, and the list can’t be read. Look at your alerts before you try again.');
const LOST = no('unanswered', 'No answer came, and nothing has changed. Try again.');

/** An order that waits, one on our own old markets and one that watches something else than a price aren't price alerts of a market here. */
type Row = PriceAlert & { market: Extract<NonNullable<PriceAlert['market']>, { kind: 'venue' }> };
const isAlert = (row: PriceAlert): row is Row =>
  row.kind === 'price' && !row.wait && row.market?.kind === 'venue' && row.status !== 'cancelled';
const alertsOf = (rows: readonly PriceAlert[]): Row[] => rows.filter(isAlert);

const conditionOf = (row: Pick<PriceAlert, 'condition' | 'direction'>): AlertCondition =>
  row.condition ?? (row.direction === 'above' ? 'greater_than' : 'less_than');
const conditionFor = (way: Alert['way'], again: boolean): AlertCondition =>
  again ? (way === 'up' ? 'crossing_up' : 'crossing_down') : way === 'up' ? 'greater_than' : 'less_than';
const noteOf = (note: string | null | undefined): string | null => note?.trim() || null;

export function createAlerts({ api, userId, kept, rang, quota, ways, again, markets, quote, permission }: AlertsDeps) {
  const peek: Get = (one) => one.read();

  /** The way it rings from here. One that rings whichever way the price crosses it follows the price of now. */
  function wayOf(get: Get, row: Row): Alert['way'] {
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
    return since && `Nobody has looked at the price since ${clock(since)}, so it can’t ring.`;
  }

  function shown(get: Get, row: Row, dark: boolean): Alert {
    const blind = row.status === 'active' ? blindBy(get, row, dark) : null;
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
    const why =
      blind ??
      (row.stopReason === 'burst' && row.status === 'stopped' ? 'It rang too often in a short time, so it was paused.' : null) ??
      (row.extras?.length ? 'It rings only while its other price holds too.' : null) ??
      (last !== null && log && !ring && !('missing' in log && log.missing === 'loading')
        ? `It rang at ${clock(last)}. The price it saw isn’t kept any more.`
        : null);
    return {
      id: row.id,
      market: row.market.symbol,
      price: canonicalPrice(row.targetPrice),
      way: wayOf(get, row),
      note: noteOf(row.message) ?? noteOf(row.name),
      again: row.frequency === 'every_crossing',
      until: row.expiresAt ? Date.parse(row.expiresAt) : null,
      state: blind ? 'blind' : state[row.status],
      why,
      rang: ring ? { at: Date.parse(ring.firedAt), price: ring.markPrice } : null,
    };
  }
  const isDark = (list: AlertList) => list.evaluation.markSource === 'dark';

  const list = live<Alerts>(
    (get) => get(userId) ?? 'visitor',
    (get) => {
      if (get(userId) === null) return { missing: 'unread', why: 'Sign in to see your alerts.' };
      const limits = valueOf(get(quota));
      return map(get(kept), (all) => ({
        list: alertsOf(all.items)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
          .map((row) => shown(get, row, isDark(all))),
        watched: 'always',
        room: limits && limits.max !== null ? Math.max(0, limits.max - limits.used) : null,
      }));
    },
  );
  const rowsNow = (): readonly PriceAlert[] => valueOf(kept.read())?.items ?? [];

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
    if (ask.on) return not(ONLY_PRICES);
    const all = valueOf(markets.read());
    const market = all?.find((one) => one.id === ask.market);
    if (!market) return not(all ? 'Choose a market that is listed.' : 'The markets can’t be read right now.');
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
    const same = findDuplicate(
      rowsNow().filter((row) => row.id !== self),
      intentOf({ ...ask, price }, way),
    );
    const room = valueOf(list.read())?.room;
    const problem =
      allowed(ask) ?? (same ? 'You have this alert already.' : self === undefined && room === 0 ? SAID.quotaReached!.words : null);
    return { way, away, problem, price };
  }
  function intentOf({ market, price, note, again: repeats = false, until }: AlertAsk, way: Alert['way']): AlertIntent {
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
    };
  }

  /** An alert as the service answered it, as a screen gets it. */
  function saved(row: PriceAlert): Alert | Refused {
    const now = valueOf(kept.read());
    return isAlert(row) ? shown(peek, row, now !== null && isDark(now)) : GONE;
  }

  /** One change of the service's list. Without an answer the list says whether it was made. */
  async function settle<T, R>(
    asked: Promise<ApiResult<T>>,
    from: (data: T) => R,
    made: (rows: readonly PriceAlert[]) => R | null,
  ): Promise<R | Refused> {
    const answer = await asked;
    if (answer.ok) {
      again('alerts');
      return from(answer.data);
    }
    const why = saidBy(answer);
    if (why) {
      if (why === GONE) again('alerts');
      return why;
    }
    const now = await listAlerts(api());
    again('alerts');
    return now.ok ? (made(now.data.items) ?? LOST) : UNSURE;
  }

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
    const before = new Set(rowsNow().map((row) => row.id));
    const going = settle<{ alert: PriceAlert }, Alert | Refused>(
      createPriceAlert(api(), intent, user),
      ({ alert }) => saved(alert),
      (rows) => {
        const mine = settleUnknownCreate(before, intent, rows);
        return mine && saved(mine);
      },
    ).finally(() => making.delete(name));
    making.set(name, going);
    return going;
  }

  /** The alert as the service has it now, or why it can't be changed. */
  function mine(id: string): Row | Refused {
    const rows = kept.read();
    if (!has(rows)) return no('unread', 'Your alerts can’t be read right now.');
    return alertsOf(rows.value.items).find((one) => one.id === id) ?? GONE;
  }

  async function change(id: string, what: Partial<Omit<AlertAsk, 'market'>>): Promise<Alert | Refused> {
    const user = userId.read();
    if (user === null) return SIGN_IN;
    const row = mine(id);
    if ('refused' in row) return row;
    if (what.on) return no('not_possible', ONLY_PRICES);
    const over = !canEdit(row);
    // The service turns one that is over on again with whatever is changed: that is only done when somebody asks for it, with a price.
    if (over && what.price === undefined) return no('over', 'It rang, or its time is over. Give it another price to turn it on again.');
    const repeats = what.again ?? row.frequency === 'every_crossing';
    const until = what.until !== undefined ? what.until : row.expiresAt ? Date.parse(row.expiresAt) : null;
    const edit: AlertEdit = {};
    if (what.price !== undefined) {
      const at = lookAt(
        {
          market: row.market.symbol,
          price: what.price,
          again: repeats,
          note: what.note ?? null,
          until: over && what.until === undefined ? null : until,
        },
        id,
      );
      if (at.problem !== null || at.way === null || at.price === null) return no('not_possible', at.problem ?? 'That can’t be watched.');
      edit.targetPrice = at.price;
      // The side it comes from follows the price of now, or it would ring at once. One that rings both ways keeps doing so.
      edit.condition = conditionOf(row) === 'crossing' && what.again !== false ? 'crossing' : conditionFor(at.way, repeats);
      if (over && what.until === undefined && until !== null && until <= Date.now()) edit.expiresAt = null;
    } else {
      const why = allowed({ again: what.again, until: what.until, note: what.note });
      if (why) return no('not_possible', why);
      if (what.again !== undefined && !(repeats && isCrossing(conditionOf(row))))
        edit.condition = conditionFor(row.direction === 'above' ? 'up' : 'down', repeats);
    }
    if (what.again !== undefined) edit.frequency = repeats ? 'every_crossing' : 'once';
    if (what.note !== undefined) edit.message = noteOf(what.note);
    if (what.until !== undefined) edit.expiresAt = what.until === null ? null : new Date(what.until).toISOString();
    if (Object.keys(edit).length === 0) return saved(row);
    return settle<{ alert: PriceAlert }, Alert | Refused>(
      updatePriceAlert(api(), id, edit, user),
      ({ alert }) => saved(alert),
      (rows) => {
        const now = rows.find((one) => one.id === id);
        const same =
          now &&
          now.status === (over ? 'active' : row.status) &&
          (edit.targetPrice === undefined || canonicalPrice(now.targetPrice) === canonicalPrice(edit.targetPrice)) &&
          (edit.condition === undefined || conditionOf(now) === edit.condition) &&
          (edit.message === undefined || (now.message ?? null) === edit.message) &&
          (edit.expiresAt === undefined ||
            (now.expiresAt ? Date.parse(now.expiresAt) : null) === (edit.expiresAt ? Date.parse(edit.expiresAt) : null));
        return same ? saved(now) : null;
      },
    );
  }

  async function pause(id: string, paused: boolean): Promise<Done> {
    const user = userId.read();
    if (user === null) return SIGN_IN;
    const done = ({ status }: Pick<PriceAlert, 'status'>): Done =>
      paused === (status !== 'active')
        ? { done: true }
        : no('over', paused ? 'It can’t be paused now.' : 'Its time is over. Set a new one.');
    return settle<{ alert: PriceAlert }, Done>(
      setPriceAlertActive(api(), id, !paused, user),
      ({ alert }) => done(alert),
      (rows) => {
        const now = rows.find((one) => one.id === id);
        return now && paused === (now.status !== 'active') ? { done: true } : null;
      },
    );
  }

  const remove = (id: string): Promise<Done> =>
    userId.read() === null
      ? Promise.resolve(SIGN_IN)
      : settle<{ deleted: boolean }, Done>(
          deletePriceAlert(api(), id),
          // One that is gone already is gone, which is what was asked.
          () => ({ done: true }),
          (rows) => (rows.some((one) => one.id === id) ? null : { done: true }),
        ).then((answer) => ('refused' in answer && answer === GONE ? { done: true } : answer));

  // ---------------------------------------------------------------- how it reaches a person

  const HERE: Way = { id: 'here', state: 'on', words: 'In the app, on every page.' };
  function stateOf({ channel, facts, wanted }: AlertWay): Way | null {
    if (channel === 'sms') return null;
    const mail = channel === 'email';
    const is = (state: Way['state'], words: string): Way => ({ id: channel, state, words });
    const may = mail ? 'granted' : permission();
    const now = channelState(channel, facts);
    if (now === 'platformOff') return is('down', mail ? 'We can’t send mail right now.' : 'We can’t send messages to a device right now.');
    if (may === 'unsupported') return is('down', 'This browser can’t show messages.');
    if (may === 'denied') return is('ask', 'This browser blocks our messages. Allow them in its own settings.');
    if (now === 'noTarget' || now === 'unverified')
      return is(
        'ask',
        mail
          ? 'Confirm your email address in your settings first.'
          : 'Switch messages on for this device in your settings first: it asks for a code.',
      );
    if (may !== 'granted') return is('ask', 'Allow messages for this device in your settings first.');
    return now === 'on' && wanted
      ? is('on', mail ? 'By mail.' : 'On your devices.')
      : is('off', mail ? 'Not by mail.' : 'Not on your devices.');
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
    if (!answer.ok) return saidBy(answer) ?? no('unanswered', 'No answer came. Look at it again before you try once more.');
    const row = 'rows' in answer.data ? answer.data.rows.find((one) => one.category === 'price_alerts' && one.channel === id) : null;
    return row?.enabled === on ? { done: true } : no('kept', 'That can’t be changed here.');
  }

  const FAILED = no('failed', 'That went wrong. Look at your alerts before you try again.');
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
    turn: (way, on) => turn(way, on).catch(() => FAILED),
  };
  return alerts;
}
