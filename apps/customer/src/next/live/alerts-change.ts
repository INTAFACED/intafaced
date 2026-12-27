/**
 * Everything that changes an alert: sending a new one, another price, pausing, removing, and how an alert reaches somebody. No first screen runs it, so it is a
 * file of its own that `alerts.ts` asks for. What stands in the list is kept there.
 */
import type { AlertWay } from '../../features/notifications/screen/alert-ways';
import { createPriceAlert, setPriceAlertActive, updatePriceAlert, type AlertEdit } from '../../features/notifications/screen/alert-changes';
import { canEdit, settleFailure, type Refusal } from '../../features/notifications/screen/alerts-model';
import {
  canonicalPrice,
  deletePriceAlert,
  directionOfCondition,
  isCrossing,
  listAlerts,
  setCategoryPref,
  setMute,
  type AlertIntent,
  type PriceAlert,
} from '../../features/notifications/screen/notify-api';
import type { ApiResult } from '../../shared/api';
import type { Refused } from '../plug';
import type { Alert, Done, Way } from '../plug/markets';
import {
  alertsOf,
  conditionFor,
  conditionOf,
  FAILED,
  GONE,
  MANY,
  no,
  noteOf,
  ONCE,
  ONLY_PRICES,
  OTHER,
  SIGN_IN,
  valueOf,
  type AlertBook,
  type Change,
  type Open,
  type Row,
  type Said,
} from './alerts';
import { has } from './store';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
const SAID: Readonly<Partial<Record<Refusal, Refused>>> = {
  signedOut: SIGN_IN,
  accountChanged: SIGN_IN,
  notFound: GONE,
  quotaReached: MANY,
  quotaOff: no('off', 'Price alerts are switched off here.'),
  notOn: no('off', 'Price alerts are switched off here.'),
  repeatOff: ONCE,
  repeatRejected: ONCE,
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
const COMING = no('saving', 'This alert is still being saved. Try again in a moment.');
const GOING = no('leaving', 'This alert is being taken away.');

type Tell = (answer: Alert | Refused) => void;
/** The changes of one alert: one is with our service, and what was chosen since then goes after it, as one. */
interface Turn {
  over: Promise<void>;
  next: { what: Change; tell: Tell[] } | null;
}
type Outcome<T> = { ok: T } | { rows: readonly PriceAlert[] } | { refused: Refused } | { nothing: 'unsure' | 'other account' };

export function createChanges({
  api,
  userId,
  kept,
  ways,
  newest,
  again,
  ours,
  put,
  listNow,
  rowsNow,
  lookAt,
  allowed,
  saved,
  waysOut,
}: AlertBook) {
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
    for (const [id, { user: whose, state, made }] of ours().open) {
      if (whose !== user || state !== 'unsure') continue;
      const row = made ? made(all.items) : (all.items.find((one) => one.id === id) ?? null);
      put(id, { open: null });
      if (row || !made) put(row?.id ?? id, { said: saidNow(user, row) });
    }
  });

  /** Sends one that stands in the list as `saving` already. */
  async function send(id: string, open: Open & Pick<Required<Open>, 'made'>, intent: AlertIntent): Promise<Alert | Refused> {
    const { user, made: mineIn } = open;
    try {
      const answer = await outcomeOf(user, createPriceAlert(api(), intent, user));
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

  /** The alert as the service has it now, or why it can't be changed. */
  function mine(id: string): Row | Refused {
    if (!has(kept.read())) return no('unread', 'Your alerts can’t be read right now.');
    return alertsOf(rowsNow()).find((one) => one.id === id) ?? GONE;
  }

  /** What this change asks of the alert as it stands, or why that can't be. */
  function editOf(row: Row, what: Change): AlertEdit | Refused {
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
      if (what.again !== undefined && !(repeats && isCrossing(conditionOf(row))))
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
    const open = ours().open.get(id);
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
      const open = ours().open.get(id);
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
    if (ours().open.get(id)?.made) return COMING;
    const done = ({ status }: Pick<PriceAlert, 'status'>): Done =>
      paused === (status !== 'active')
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
    return now && paused === (now.status !== 'active') ? { done: true } : LOST;
  }

  const leaving = new Map<string, Promise<Done>>();
  function remove(id: string): Promise<Done> {
    const user = userId.read();
    if (user === null) return Promise.resolve(SIGN_IN);
    const open = ours().open.get(id);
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
    const open = ours().open.get(id);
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

  async function turn(id: Way['id'], on: boolean): Promise<Done> {
    if (userId.read() === null) return SIGN_IN;
    if (id === 'here') return on ? { done: true } : no('here', 'The app itself always tells you.');
    if (id === 'push') return no('way', 'Price alerts don’t go to devices.');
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
  return { send, change, pause, remove, turn };
}
