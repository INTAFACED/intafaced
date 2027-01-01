/**
 * The rules a person gave themselves, for real orders. Our service keeps them, counts the day and turns down what breaks one, so no screen,
 * no other tab and no order that waits gets past them. This reads them, says before a yes what a change does, and takes away the orders that
 * wait to open something: at once when somebody is done, or sets a limit that today has reached already. When a limit is reached later, or
 * the orders couldn't be read, our service does it (`own-rule-watch.ts` in svc-trade), for whoever let it act on their stops (`watched`).
 */
import { COOL_DOWN_GET, COOL_DOWN_HOLD, COOL_DOWN_OFF, COOL_DOWN_SET } from '@intafaced/contracts/trade-cool-down-procedures';
import {
  DAILY_LOSS_GET,
  DAILY_LOSS_OFF,
  DAILY_LOSS_SET,
  DAILY_LOSS_SET_FOR_TOMORROW,
} from '@intafaced/contracts/trade-daily-loss-procedures';
import { TRADE_LIMIT_OFF, TRADE_LIMIT_SET } from '@intafaced/contracts/trade-limit-procedures';
import type { VenueOrder } from '../../../features/trade/venue-api';
import type { ApiClient, ApiResult } from '../../../shared/api';
import {
  A_DAY,
  doneSaid,
  doneSays,
  entries,
  limitSaid,
  limitSays,
  looser,
  moment,
  oddRule,
  orderWords,
  warnSays,
  type LimitNow,
  type Names,
  type Trading,
} from '../../base/reviews';
import type { Draft, Live, Order, Outcome, Plug, Position, Reviewed, Time } from '../../plug';
import type { AloneRun } from '../../plug/alone';
import type { Answer, Before } from '../../plug/person';
import type { Rest, RestOrder, Rules } from '../../plug/rest';
import { compare, dec, ZERO } from '../orders/amounts';
import { isVenueOrderFinal } from '../orders/order-status';
import { refusedAs } from '../orders/words';
import { all, live, type Answer as Reading, type Get, type Store } from '../store';
import { rulesOf, type Count, type DayLoss, type Pause } from './met';

export interface RulesDeps {
  whose(get: Get): string;
  loss: Store<Reading<DayLoss>>;
  pause: Store<Reading<Pause>>;
  count: Store<Reading<Count>>;
  /** Reads all three again. */
  again(): void;
  owner(): string | null;
  api(): Pick<ApiClient, 'call'>;
  orders: Live<readonly Order[]>;
  positions: Live<readonly Position[]>;
  names: Names;
  /** What trades by itself for them: a limit for a day ends it. */
  ideas: Live<readonly AloneRun[]>;
  review: (draft: Draft) => ReturnType<Plug['review']>;
  send: (reviewed: Reviewed) => Promise<Outcome>;
  /** It was placed here, so it can be cancelled here. */
  ours(id: string): boolean;
  /** What the exchange itself says about an order. Null: it doesn't say, or nobody could read it. */
  became(id: string): Promise<Pick<VenueOrder, 'status' | 'filled'> | null>;
  /** INTAFACED may cancel for this person while they are away. Null: nobody could read whether it may. */
  watched(): boolean | null;
  /** A borrowed account stands in place of theirs. What they set there holds for them, so for their own account as well. */
  borrowed(): boolean;
}
type RuleOrder = Extract<RestOrder, { do: 'rule' }>;
interface Swept {
  readonly gone: number;
  /** What didn't simply go: it still waits, it filled first, or nobody can say. */
  readonly left: readonly string[];
}

const NO_WALLET = 'Connect the wallet you trade with first.';
const UNREAD = 'Your limits can’t be read right now, so nothing is changed. Try again in a moment.';
const SILENT = 'No answer came, so it may count already. Look at your limits before you try again.';
const OWN_TOO = 'It holds for your own account too.';
const LOOKS = 5;
const LOOK_MS = 500;

const valueOf = <T>(one: Live<T>): T | null => {
  const now = one.read();
  return 'value' in now ? now.value : null;
};
const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
/** Our service said no by itself. Anything else may have arrived. */
const turnedDown = (answer: Extract<ApiResult<unknown>, { ok: false }>): boolean =>
  answer.status !== undefined && answer.status >= 400 && answer.status < 500;

export function createRules(deps: RulesDeps): Required<Pick<Rest, 'rules' | 'before' | 'do'>> {
  const { names } = deps;
  const rules: Live<Rules> = live(deps.whose, (get) => {
    // Whoever can set a rule is told what it does to their ideas, so those are read by then.
    get(deps.ideas);
    return all([get(deps.loss), get(deps.pause), get(deps.count)] as const, (loss, pause, count) =>
      rulesOf(loss, pause, count, Date.now()),
    );
  });
  const ideas = (): Trading => {
    const now = deps.ideas.read();
    if (now.is === 'loading') return 'loading';
    // "None" of before is no answer about now.
    return now.is === 'known' || (now.is === 'old' && now.value.length > 0) ? now.value : null;
  };
  const reachedAt = (): Time | null => {
    const now = deps.loss.read(),
      at = 'value' in now ? now.value.today?.reachedAt : null;
    return at ? Date.parse(at) : null;
  };
  const seen = () => ({ now: Date.now(), orders: valueOf(deps.orders), positions: valueOf(deps.positions), names });

  const alone = (): boolean | null => {
    const watched = deps.watched();
    return watched === null ? null : !watched;
  };

  const no = (refused: string): Before => ({ refused, takes: [] });
  const yes = (...takes: string[]): Before => ({ refused: null, takes: deps.borrowed() ? [...takes, OWN_TOO] : takes });

  function before(order: RestOrder): Before {
    if (order.do !== 'rule' && order.do !== 'done') return no('That can’t be done here.');
    if (!deps.owner()) return no(NO_WALLET);
    const now = valueOf(rules);
    if (order.do === 'done') {
      const says = doneSays({ ...seen(), until: order.until, was: now?.done ?? null, alone: alone(), ideas: ideas() });
      return 'refused' in says ? no(says.refused) : yes(...says.lines);
    }
    const odd = oddRule(order);
    if (odd) return no(odd);
    if (!now) return no(UNREAD);
    const later = looser(now, order);
    if ('dayLoss' in order && (order.dayLoss === null || order.dayLoss.hard)) {
      const was = now.dayLoss.now;
      return yes(
        ...limitSays({
          ...seen(),
          most: order.dayLoss?.most ?? null,
          was: was?.hard ? was.most : null,
          later: later ? Date.now() + A_DAY : null,
          lost: now.today.lost,
          reached: now.met?.rule === 'dayLoss' && now.met.holds && now.today.lost !== null,
          reachedAt: reachedAt(),
          until: now.today.until,
          ideas: ideas(),
          tomorrow: order.dayLoss?.from === 'tomorrow',
          alone: alone(),
        }),
      );
    }
    const warns =
      'dayLoss' in order && order.dayLoss
        ? warnSays({ now: Date.now(), most: order.dayLoss.most, lost: now.today.lost, until: now.today.until, ideas: ideas(), later })
        : [];
    return later
      ? yes('That is looser than now, so it counts in 24 hours.', 'Until then your rule stays as it is.', ...warns)
      : yes('It counts at once.', 'Making it looser later takes 24 hours.', ...warns, 'You can always close.');
  }

  /** What became of one order that was to go, from the exchange's own record. Null: it went, and nothing more of it filled. */
  async function endOf(order: Order, why: string): Promise<{ went: boolean; words: string | null }> {
    const words = orderWords(order, names);
    let last: Awaited<ReturnType<RulesDeps['became']>> = null;
    for (let look = 0; look < LOOKS; look += 1) {
      if (look > 0) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
      last = (await deps.became(order.id).catch(() => null)) ?? last;
      if (last && isVenueOrderFinal(last.status)) break;
    }
    if (!last) return { went: false, words: `Nobody can say yet what became of ${words}. Look at your orders.` };
    if (last.status === 'filled') return { went: false, words: `${capital(words)} filled before it could be cancelled.` };
    if (!isVenueOrderFinal(last.status)) return { went: false, words: `Still waits: ${words}.${why ? ` ${why}` : ''}` };
    const more = typeof order.filled === 'string' && compare(dec(last.filled) ?? ZERO, dec(order.filled) ?? ZERO) > 0;
    return { went: true, words: more ? `Part of ${words} filled before it was cancelled.` : null };
  }

  let sweeping: Promise<Swept> | null = null;
  /** Takes away what waits to open something. Each order is asked about at the exchange afterwards: "cancelled" is its word, never ours. */
  const sweep = (): Promise<Swept> => (sweeping ??= sweepNow().finally(() => (sweeping = null)));
  async function sweepNow(): Promise<Swept> {
    const { orders, positions } = seen();
    if (!orders || (orders.length > 0 && !positions))
      return { gone: 0, left: ['Your waiting orders can’t be read right now. Look at them: those that open something should go too.'] };
    const going = entries(orders, positions ?? [], names);
    const mine = going.filter((one) => deps.ours(one.id));
    const left = going
      .filter((one) => !mine.includes(one))
      .map((one) => `Still waits: ${orderWords(one, names)}. It wasn’t placed here, so cancel it where you placed it.`);
    if (mine.length === 0) return { gone: 0, left };
    const reviewed = await deps.review({ do: 'cancel', orders: mine.map((one) => one.id) });
    const answer = 'refused' in reviewed ? reviewed : await deps.send(reviewed);
    const whyOf = (one: Order): string => {
      if (!('result' in answer) || answer.result !== 'accepted') return answer.words;
      return answer.parts?.find((part) => part.market === one.market && part.state !== 'done')?.words ?? '';
    };
    const ends = await Promise.all(mine.map((one) => endOf(one, whyOf(one))));
    return { gone: ends.filter((one) => one.went).length, left: [...left, ...ends.flatMap((one) => one.words ?? [])] };
  }

  const answered = (words: string, left: readonly string[] = []): Answer =>
    left.length > 0 ? { result: 'unanswered', words } : { result: 'done', words };
  const failed = (answer: Extract<ApiResult<unknown>, { ok: false }>): Answer => {
    const { refused, words } = refusedAs(answer);
    return turnedDown(answer) ? { result: 'refused', code: refused, words } : { result: 'unanswered', words: SILENT };
  };

  async function done(owner: string, until: Time): Promise<Answer> {
    const asked = await deps.api().call(COOL_DOWN_HOLD, { owner, until: new Date(until).toISOString() });
    let stands = asked.ok ? Date.parse(asked.data.until) : null;
    if (!asked.ok && !turnedDown(asked)) {
      // Asking twice changes nothing, but the answer says whether it counts.
      const now = await deps.api().call(COOL_DOWN_GET, { owner });
      const held = now.ok && now.data.held ? Date.parse(now.data.held.until) : 0;
      if (held >= until) stands = held;
    }
    deps.again();
    if (!asked.ok && stands === null) return failed(asked);
    const { gone, left } = await sweep();
    return answered(doneSaid(stands ?? until, Date.now(), gone, left), left);
  }

  async function setDayLoss(owner: string, to: Extract<RuleOrder, { dayLoss: unknown }>['dayLoss']): Promise<Answer> {
    const api = deps.api();
    const mode = to?.hard ? 'blocking' : 'advisory';
    const set = to?.from === 'tomorrow' ? DAILY_LOSS_SET_FOR_TOMORROW : DAILY_LOSS_SET;
    const asked = to ? await api.call(set, { owner, limit: to.most, mode }) : await api.call(DAILY_LOSS_OFF, { owner });
    // The exchange is away, and the service says so before it changes anything.
    if (!asked.ok && asked.code === 'trade.daily_loss_unavailable') {
      deps.again();
      return { result: 'refused', code: asked.code, words: UNREAD };
    }
    // Setting the same thing twice changes nothing, so what stands now is the answer that was lost.
    const now = asked.ok || turnedDown(asked) ? asked : await api.call(DAILY_LOSS_GET, { owner });
    deps.again();
    const same = (terms: DayLoss['active']): boolean =>
      to === null ? terms === null : terms !== null && terms.mode === mode && compare(dec(terms.limit) ?? ZERO, dec(to.most) ?? ZERO) === 0;
    if (!now.ok) return failed(now);
    const { active, pending, today } = now.data;
    if (pending && same(pending.terms))
      return answered(
        to?.from === 'tomorrow'
          ? `It counts from ${moment(Date.parse(pending.effectiveAt), Date.now())}. ${active ? 'Until then your limit stays as it is.' : 'Today stays as it is.'}`
          : 'It counts in 24 hours. Until then your limit stays as it is.',
      );
    if (!same(active)) return { result: 'unanswered', words: SILENT };
    if (!to?.hard) return answered(to ? 'It counts from now.' : 'There is no limit on a day any more.');
    const at = Date.now();
    const reached = today?.reached ?? false;
    const { gone, left } = reached ? await sweep() : { gone: 0, left: [] };
    const x: Pick<LimitNow, 'now' | 'lost' | 'until' | 'reached' | 'reachedAt' | 'ideas'> = {
      now: at,
      lost: today?.loss ?? null,
      reached,
      until: today ? Date.parse(today.resetsAt) : at + A_DAY,
      reachedAt: today?.reachedAt ? Date.parse(today.reachedAt) : null,
      ideas: ideas(),
    };
    return answered(limitSaid({ ...x, most: to.most }, gone, left), left);
  }

  async function setOther(owner: string, order: Exclude<RuleOrder, { dayLoss: unknown }>, later: boolean): Promise<Answer> {
    const api = deps.api();
    const modeOf = (one: { hard: boolean }) => (one.hard ? 'blocking' : 'advisory');
    const ask = () => {
      if ('pause' in order)
        return order.pause
          ? api.call(COOL_DOWN_SET, { owner, minutes: order.pause.minutes, mode: modeOf(order.pause) })
          : api.call(COOL_DOWN_OFF, { owner });
      const { count } = order;
      return count
        ? api.call(TRADE_LIMIT_SET, { owner, perHour: count.hour, perDay: count.day, mode: modeOf(count) })
        : api.call(TRADE_LIMIT_OFF, { owner });
    };
    const asked: ApiResult<Pause | Count> = await ask();
    deps.again();
    return asked.ok ? answered(later ? 'It counts in 24 hours.' : 'It counts from now.') : failed(asked);
  }

  async function act(order: RestOrder): Promise<Answer> {
    const { refused } = before(order);
    if (refused) return { result: 'refused', code: 'next.not_now', words: refused };
    const owner = deps.owner();
    if (!owner || (order.do !== 'rule' && order.do !== 'done')) return { result: 'refused', code: 'next.no_wallet', words: NO_WALLET };
    if (order.do === 'done') return done(owner, order.until);
    if ('dayLoss' in order) return setDayLoss(owner, order.dayLoss);
    const now = valueOf(rules);
    return setOther(owner, order, now !== null && looser(now, order));
  }

  return { rules, before, do: act };
}
