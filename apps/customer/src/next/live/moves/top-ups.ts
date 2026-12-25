/**
 * Margin that goes into a trade by itself. Our service watches the trade, also while no page is open, and adds the same amount each time no
 * more than a level is left in it, up to a limit. What is set here is a setting and no order: asking for the same one again changes nothing,
 * so an answer that was lost never makes two of it.
 */
import { div, mul } from '@intafaced/money-math';
import type { AUTO_TOP_UP_GET } from '@intafaced/contracts/trade-auto-top-up-procedures';
import type { z } from 'zod';
import { add, compare, dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import { canonical, inMarket, type Acting } from '../../../features/trade/plain';
import type { ApiResult } from '../../../shared/api';
import type { Dec, Draft, Outcome, Preview, Problem, Refused, Reviewed, Short, TopUp, Underway } from '../../plug';
import { cents, noAnswer, refusedAs, shown, type Refusal } from '../orders/words';
import { downTo, refusal, upTo } from './coin-figures';

type Asked = Extract<Draft, { do: 'top up' }>;
type Terms = Exclude<Asked['set'], 'off'>;
type Answer = z.output<(typeof AUTO_TOP_UP_GET)['output']>;
export type TopUpView = Pick<Answer, 'position' | 'setting' | 'topUps'> & { readonly permission: { readonly approved: boolean } | null };
/** Where the exchange closes a trade by force. Null: it can't be told. */
export type End = Dec | 'none' | null;

const REVIEW_MS = 30_000;
const TRIES = 4;
/** The exchange counts margin in millionths of a dollar. */
const MOST_PLACES = 6;

/** What is known about the trade that money goes into. */
export interface TradeNow {
  readonly base: string;
  readonly side: 'long' | 'short';
  readonly size: string;
  readonly mark: string;
  /** What was put behind it, and what it made or lost since. */
  readonly margin: string;
  readonly result: string;
  readonly free: string | null;
  /** Its nearest stop. */
  readonly stop: Dec | null;
  readonly step: (at: string) => string;
  /** Where the exchange closes it by force with this much more behind it. */
  readonly endWith: (more: string) => End;
  /** What is switched on for it. Null: nothing. */
  readonly set: TopUp | null;
  /** Whether our service may add margin for this person. */
  readonly allowed: boolean | null;
}
export interface TopUpsDeps {
  readonly calls: () => {
    get(owner: string, market: string): Promise<ApiResult<TopUpView>>;
    set(owner: string, market: string, terms: Terms): Promise<ApiResult<TopUpView>>;
    off(owner: string, market: string): Promise<ApiResult<TopUpView>>;
  };
  readonly acting: () => Acting;
  /** What is known this moment, for a screen. */
  readonly glance: (market: string) => TradeNow | { readonly why: string; readonly reading?: true };
  /** The same, asked again: for a review. */
  readonly fresh: (owner: string, market: string) => Promise<TradeNow | Refusal>;
  readonly standing: () => Short;
  readonly allow: () => { readonly words: string; readonly next: NonNullable<Problem['next']> };
  readonly moved?: () => void;
  readonly locks?: Pick<LockManager, 'request'>;
  readonly pause?: () => Promise<void>;
}

/** What our service says of it, for a person. */
export function topUpOf({ setting, topUps }: Pick<TopUpView, 'setting' | 'topUps'>): TopUp | null {
  if (!setting?.on) return null;
  const spent = setting.stopped === 'cap' || setting.stopped === 'permission_cap';
  return {
    at: canonical(setting.triggerLevel),
    each: canonical(setting.amountEach),
    most: canonical(setting.cap),
    added: canonical(setting.added),
    is:
      setting.stopped === 'unsettled' || topUps.some((one) => one.state === 'sending')
        ? 'asks'
        : spent
          ? 'spent'
          : setting.armed
            ? 'watches'
            : 'waits',
    adds: [...topUps]
      .sort((a, b) => b.sequence - a.sequence)
      .map((one) => ({
        amount: canonical(one.amount),
        time: Date.parse(one.at),
        state: one.state,
        ...(one.refusal ? { why: one.refusal } : {}),
      })),
  };
}
const sameTerms = (a: Terms | null, b: Terms | null): boolean =>
  a === null || b === null ? a === b : ([a.at, a.each, a.most] as const).every((one, i) => same(one, [b.at, b.each, b.most][i]!));
const same = (a: string, b: string): boolean => compare(dec(a) ?? ZERO, dec(b) ?? ZERO) === 0;
const places = (amount: string): number => canonical(amount).split('.')[1]?.length ?? 0;
const isRefusal = (one: object): one is Refusal => 'refused' in one;
const WALLET_FIRST = refusal('next.no_wallet', 'Connect the wallet you trade with first.');
const money = (value: Scaled | string): string => `$${cents(typeof value === 'string' ? value : str(value))}`;
/** A typed amount keeps every digit it has. */
const typed = (value: string): string => (places(value) > 2 ? `$${shown(value)}` : money(value));

interface Judged {
  readonly problems: readonly Problem[];
  readonly terms: Terms | null;
  readonly preview: Preview;
  readonly words: string;
}
interface Made {
  readonly owner: string;
  readonly judged: Judged;
  /** What was switched on when it was reviewed. */
  readonly was: TopUp | null;
  readonly side: 'long' | 'short';
  sending?: Promise<Outcome>;
}

export function createTopUps(deps: TopUpsDeps) {
  const { calls, acting, moved } = deps;
  const locks = deps.locks ?? navigator.locks;
  const pause = deps.pause ?? (() => new Promise<void>((go) => setTimeout(go, 900)));
  const made = new WeakMap<Reviewed, Made>();
  let names = 0;

  const isMine = (draft: Draft): draft is Asked => draft.do === 'top up';

  function judge(draft: Asked, now: TradeNow): Judged {
    const { base, side, set } = now;
    const problems: Problem[] = [];
    const say = (field: Problem['field'], words: string, more: Partial<Problem> = {}) =>
      void problems.push({ field, words, weight: 'stops', ...more });
    const trade = `${base} ${side}`;
    const size = dec(now.size) ?? ZERO;
    const left = add(dec(now.margin) ?? ZERO, dec(now.result) ?? ZERO);
    const free = dec(now.free);
    /** What is left in it once the price stands there, as it is now. */
    const leftAt = (price: Scaled): Scaled => {
      const move = sub(price, dec(now.mark) ?? ZERO);
      return add(left, mul(size, side === 'long' ? move : -move, 'floor'));
    };
    const terms = draft.set === 'off' ? null : draft.set;
    const [at, each, most] = [dec(terms?.at), dec(terms?.each), dec(terms?.most)];
    const added = dec(set?.added) ?? ZERO;

    let starts: string | null = null;
    let times = 0;
    if (terms === null) {
      if (set === null) say('market', `Nothing tops your ${trade} up by itself.`);
    } else {
      if (at !== null && at > ZERO && size > ZERO) {
        // The first price of this market at which no more than the level is left, seen from now.
        const by = div(sub(left, at), size, side === 'long' ? 'ceil' : 'floor');
        const exact = side === 'long' ? sub(dec(now.mark) ?? ZERO, by) : add(dec(now.mark) ?? ZERO, by);
        const step = exact > ZERO ? now.step(str(exact)) : null;
        starts = step === null ? null : str(side === 'long' ? downTo(exact, step) : upTo(exact, step));
      }
      const end = now.endWith('0');
      const atEnd = end === null || end === 'none' ? null : leftAt(dec(end) ?? ZERO);
      for (const [field, value, words] of [
        ['price', at, 'At how much left does it start?'],
        ['size', each, 'How much does it add each time?'],
        ['most', most, 'How much may it add in all?'],
      ] as const)
        if (value === null || value <= ZERO) say(field, words);
        else if (places(str(value)) > MOST_PLACES) say(field, `Dollars have at most ${MOST_PLACES} digits after the point.`);
      if (problems.length === 0 && at !== null && each !== null && most !== null) {
        if (at >= left)
          say('price', `Your ${trade} has ${money(left)} left now, its result counted. Choose less, or add margin by hand now.`);
        else if (atEnd !== null && at <= atEnd)
          say('price', `Too late: the exchange closes this trade by force when about ${money(atEnd)} is left. Choose more than that.`);
        if (most < each) say('most', `In all it has to be at least one time: ${typed(terms.each)}.`);
        else if (most < add(added, each))
          say('most', `It added ${money(added)} already, so for one more time it has to be at least ${money(add(added, each))} in all.`);
        else times = Number(div(sub(most, added), each, 'floor') / dec('1')!);
        if (free !== null && each > free) say('size', `You have ${money(downTo(free, '0.01'))} free. What isn’t there can’t be added.`);
        else if (free !== null && times > 0 && mul(each, dec(String(times))!, 'floor') > free)
          problems.push({
            field: 'most',
            words: `You have ${money(downTo(free, '0.01'))} free now. What isn’t free when it is needed can’t be added.`,
            weight: 'warns',
          });
      }
      const guard = dec(now.stop);
      if (starts !== null && guard !== null && (side === 'long' ? guard >= dec(starts)! : guard <= dec(starts)!))
        problems.push({
          field: 'price',
          words: `Your stop at ${shown(now.stop!)} comes first, before anything is added.`,
          weight: 'warns',
        });
      const stops = problems.some((one) => one.weight === 'stops');
      if (!stops && now.allowed === false) {
        const { words, next } = deps.allow();
        say('account', words, { next });
      }
      if (!stops && now.allowed === null)
        say('account', 'It can’t be read right now whether we may add margin for you. Try again in a moment.');
    }

    const after = (count: number): End =>
      each === null || each <= ZERO || count <= 0 ? null : now.endWith(str(mul(each, dec(String(count))!, 'floor')));
    const standing = deps.standing();
    const all = each === null ? ZERO : mul(each, dec(String(times)) ?? ZERO, 'floor');
    return {
      problems,
      terms: terms && { at: canonical(terms.at), each: canonical(terms.each), most: canonical(terms.most) },
      words:
        terms === null
          ? `Nothing goes into your ${trade} by itself any more.${added > ZERO ? ` The ${money(added)} it added stay in the trade.` : ''}`
          : [
              `Each time no more than ${typed(terms.at)} is left in your ${trade}, ${typed(terms.each)} of your free money goes into it.`,
              ...(starts === null ? [] : [`From now that is at about ${shown(starts)}.`]),
              times === 1 ? `Once, and then no more.` : `At most ${times} times, ${money(all)} in all.`,
              'Our service does it, also when this page is closed. In a sudden move it can come too late, so it is no stop.',
            ].join(' '),
      preview: {
        ...NOTHING,
        problems,
        topUp: {
          left: str(left),
          free: now.free,
          starts,
          times,
          ends: { now: now.endWith('0'), once: after(Math.min(1, times)), all: after(times) },
        },
        before: standing,
        after: standing,
      },
    };
  }

  function preview(draft: Draft): Preview {
    if (!isMine(draft)) return NOTHING;
    const now = deps.glance(draft.market);
    if (!('why' in now)) return judge(draft, now).preview;
    return { ...NOTHING, problems: [{ field: 'market', words: now.why, weight: 'stops', ...(now.reading ? { reading: true } : {}) }] };
  }

  async function reviewNow(asked: Draft): Promise<Reviewed | Refused> {
    const draft = structuredClone(asked);
    if (!isMine(draft)) return refusal('next.failed', 'That went wrong. Nothing was sent.');
    const { owner } = acting();
    if (!owner) return WALLET_FIRST;
    const now = await deps.fresh(owner, draft.market);
    if (isRefusal(now)) return now;
    const judged = judge(draft, now);
    const first = judged.problems.find((one) => one.weight === 'stops');
    if (first) return { ...refusal('next.no_top_up', first.words), ...(first.next ? { next: first.next } : {}) };
    if (acting().owner !== owner) return refusal('next.other_wallet', 'Another wallet is connected now. Review it again.');
    const reviewed = Object.freeze({
      id: `${draft.market}-top-up-${Date.now().toString(36)}-${(names += 1)}`,
      draft: Object.freeze(draft),
      preview: judged.preview,
      words: judged.words,
      until: Date.now() + REVIEW_MS,
    }) as Reviewed;
    made.set(reviewed, { owner, judged, was: now.set, side: now.side });
    return reviewed;
  }

  // ---------------------------------------------------------------- sending it

  const refused = (why: Refusal): Outcome => ({ result: 'refused', code: why.refused, words: why.words });
  /** Asked again until it is answered. Each of these questions means the same however often it arrives. */
  async function answered(ask: () => Promise<ApiResult<TopUpView>>): Promise<ApiResult<TopUpView>> {
    let last = await ask();
    for (let tries = 1; tries < TRIES && noAnswer(last); tries += 1) {
      await pause();
      last = await ask();
    }
    return last;
  }

  function send(reviewed: Reviewed, underway?: Underway): Promise<Outcome> {
    const mine = made.get(reviewed);
    if (!mine) return Promise.resolve(refused(refusal('next.not_reviewed', 'Review this first. Nothing was sent.')));
    if (!mine.sending) {
      let left = false;
      const leaves = () => {
        left = true;
        underway?.left();
      };
      mine.sending = sendOnce(reviewed, mine, leaves)
        .catch((): Outcome => (left ? unheard(reviewed) : refused(refusal('next.failed', 'That went wrong before anything was sent.'))))
        .finally(() => moved?.());
    }
    return mine.sending;
  }
  const marketOf = ({ draft }: Reviewed): string => (draft as Asked).market;
  const unheard = (one: Reviewed): Outcome => ({
    result: 'unanswered',
    words:
      (one.draft as Asked).set === 'off'
        ? 'No answer yet, so it may still top this trade up. Look at its margin.'
        : 'No answer yet, so don’t count on it. Look at the margin of this trade: it says whether it tops itself up.',
  });
  const DONE: Outcome = { result: 'accepted', filled: '0', price: null, orders: [], protected: false };

  async function sendOnce(reviewed: Reviewed, { owner, judged, was, side }: Made, leaves: () => void): Promise<Outcome> {
    const market = marketOf(reviewed);
    const { terms } = judged;
    return inMarket({ locks, owner, market, alone: true }, async (free): Promise<Outcome> => {
      if (!free) return refused(refusal('next.busy', 'Something else is being sent in this market right now. Nothing was sent from here.'));
      if (Date.now() >= reviewed.until)
        return refused(refusal('next.review_old', 'This review is too old. Nothing was sent. Review it again.'));
      if (acting().owner?.toLowerCase() !== owner.toLowerCase())
        return refused(refusal('next.other_wallet', 'Another wallet is connected now. Nothing was sent. Review it again.'));
      if (terms !== null) {
        // Another trade in this market is not the one that was looked at.
        const now = await deps.fresh(owner, market);
        if (isRefusal(now)) return refused(now);
        const no =
          now.side !== side ? null : judge({ do: 'top up', market, set: terms }, now).problems.find((one) => one.weight === 'stops');
        if (now.side !== side || no || !sameTerms(now.set, was))
          return refused(
            refusal('next.changed', `${no?.words ?? 'This trade changed since you looked.'} Nothing was sent. Review it again.`),
          );
      }
      leaves();
      const ask = () => (terms === null ? calls().off(owner, market) : calls().set(owner, market, terms));
      let doubt = false;
      const last = await answered(async () => {
        const one = await ask();
        doubt ||= !one.ok && one.reason === 'uncertain';
        return one;
      });
      // A refusal of a later try proves nothing about the first one: what our service has written down decides.
      const now = last.ok || !doubt ? last : await answered(() => calls().get(owner, market));
      if (!now.ok) return doubt ? unheard(reviewed) : refused(refusedAs(now));
      const set = topUpOf(now.data);
      if (!sameTerms(set, terms))
        return doubt
          ? unheard(reviewed)
          : refused(refusal('next.no_top_up', 'Our service kept something else than you asked for. Look at the margin of this trade.'));
      if (terms !== null && !now.data.permission?.approved) {
        // Nobody would add anything: then nothing may say that it does.
        const gone = await answered(() => calls().off(owner, market));
        if (!gone.ok || gone.data.setting?.on)
          return {
            result: 'unanswered',
            words: 'Automatic top-up may still be on. Nothing is added until you give permission. Check the margin of this trade.',
          };
        return refused(refusal('next.not_allowed', `${deps.allow().words} Nothing is switched on.`));
      }
      return DONE;
    });
  }

  return {
    isMine,
    preview,
    made: (reviewed: Reviewed): boolean => made.has(reviewed),
    review: (draft: Draft): Promise<Reviewed | Refused> =>
      reviewNow(draft).catch(() => refusal('next.failed', 'That went wrong. Nothing was sent.')),
    send,
  };
}
const NOTHING: Preview = {
  problems: [],
  size: null,
  value: null,
  margin: null,
  price: null,
  slippage: null,
  worst: null,
  fee: null,
  liquidation: { before: null, after: null },
  ifStop: null,
  ifTarget: null,
  before: { equity: null, free: null, marginUsed: null },
  after: { equity: null, free: null, marginUsed: null },
};
export type TopUps = ReturnType<typeof createTopUps>;
