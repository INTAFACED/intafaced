/** Adapt a live account to the same read-only questions a standalone client can ask. */
import type { Dec, Live, Market, MarketId, Plug } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import type { ActivityAsk } from '../../plug/money.ts';
import { daysTo } from '../afford.ts';
import { coverOf } from '../cover.ts';
import { leaveTitle } from '../leave-words.ts';
import { dayDate, shownZone } from '../shared.ts';
import { isTold, urgencyOf } from '../one-line.ts';
import { forBills, safeUnread } from '../safe-short.ts';
import { scheduleLists, scheduledOrders } from '../spread-orders.ts';
import { isBehind, stillLoading } from '../still-loading.ts';
import { cmp, isDec, max, sub } from '../dec.ts';
import { accountAmount } from '../total.ts';
import { alsoNow } from '../also.ts';
import { behindEach, ratesEach } from '../aside.ts';
import { offeredStop, standsAlone } from '../worst-day.ts';
import { askNoStopButton, stopAction } from '../stop-words.ts';
import { asksRealTrades } from './desk-things.ts';
import type { Shelf } from './markets.ts';
import { plain } from './plain.ts';
import { inOurWords } from './our-words.ts';
import { lostThing } from './room-names.ts';
import { answer } from './typed.ts';
import { besideNames, besideOf, type BesideNow } from './beside.ts';
import { room, sendMoney } from './deeds.ts';
import { asksMarkets, asksTaxes } from './question-words.ts';
import { answerQuestion, questionOf, sentence, type Question, type QuestionFacts } from './questions.ts';
import { asksAfford, ordinary } from './ordinary.ts';
import { soundsLikeQuestion } from './shared-words.ts';
import { besideTheirs, lookedAtAnswer } from './looked-at.ts';
import { FALLS, stopsPicture } from './account-picture.ts';
import type { Act, Row, Seen } from './rows.ts';
import { wholeComes, wholeOf } from './whole.ts';
import { asksWord, manualSays } from '../manual.ts';
import { asksSafe, asksUp } from '../open-pages.ts';
import { current, questionsOn } from './suggestion.ts';

/** Its answer of now is on its way: the first one, or a newer one than what stands there. Every read is asked again by itself. */
const coming = (source?: Live<unknown>): boolean => ['loading', 'old'].includes(source?.read().is ?? '');
/** It has never answered. Where the last answer is good enough, only this is worth waiting for. */
const first = (source?: Live<unknown>): boolean => source?.read().is === 'loading';

function span(q: Question, now: number): ActivityAsk {
  const d = new Date(now);
  const day = (offset: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
  const monday = -((d.getDay() + 6) % 7);
  switch (q.when) {
    case 'yesterday':
      return { from: day(-1), to: day(0) };
    case 'today':
      return { from: day(0), to: day(1) };
    case 'week':
      return { from: day(-6), to: day(1) };
    case 'this week':
      return { from: day(monday), to: day(1) };
    case 'last week':
      return { from: day(monday - 7), to: day(monday) };
  }
}

// Some tickers are also ordinary words in account questions.
const ordinaryWords = new Set(
  'i a in on it my am me all the us is up go now will one to so at an for do was ist bin wie mir die der und mit im ich wo aus auf von no or and if this can you open money safe long short trade risk sleep time day fee gas last today free only move own just live first near are keep not off out down red yes cash cost did what how when where why which could would that get make has been got paid say any more than bank fees order orders bed away still big worth week well with stop auto save help app tab browser page phone laptop computer'.split(
    ' ',
  ),
);

/** A named coin must never receive a figure for the whole account. */
function scoped(s: Seen, names: Shelf, text: string): boolean {
  const said = plain(text),
    words = said.split(' ');
  if (words.some((w) => w.length >= 2 && !ordinaryWords.has(w) && (names.calls.has(w) || names.said.has(w)))) return true;
  // "Safe Superintelligence" is a company, and not "am I safe". Only the list of assets knows every full name.
  return words.length > 1 && (s.plug.daily?.find(text, 3) ?? []).some((f) => plain(f.asset.name ?? '') === said);
}

// The optional Money feed owns both exact figures. A higher personal savings goal is not an unpaid bill.
function billCover(p: Plug, now: number): QuestionFacts['cover'] {
  const saved = current(p.safeMoney?.status),
    bills = current(p.bills);
  if (
    !bills ||
    !saved?.billsTotal ||
    !saved.outsideSafe ||
    !isDec(saved.billsTotal) ||
    !isDec(saved.outsideSafe) ||
    cmp(saved.billsTotal, '0') <= 0
  )
    return null;
  const day = 86_400_000;
  const open = bills.filter((b) => !b.locked);
  const due = open.map((b) => b.dueAt ?? now + b.dueDays * day);
  if (!due.length || due.some((at) => !Number.isFinite(at) || at > now + 45 * day)) return null;
  const last = Math.max(...due);
  const next = open[due.indexOf(Math.min(...due))]!;
  return {
    short: max('0', sub(saved.billsTotal, saved.outsideSafe)),
    through: last < now ? null : dayDate(last, shownZone(), now, { year: true }),
    ...(isDec(next.amount) && { next: { name: next.name, amount: next.amount, days: daysTo(next, now) } }),
  };
}

/**
 * The stop for a trade the answer names: for a bare trade without a stop the same judge-verified price as Home
 * (`walk.stops` / `lines.stops`, else `offeredStop`), otherwise the trade's warning or walk-away proposal.
 */
function stopOf(
  market: string,
  words: string,
  { dangers, walk, positions, worstDay }: QuestionFacts,
  markets: readonly Market[] | null,
  sharedStops?: Readonly<Record<MarketId, Dec>> | null,
  buttonOverride?: string | null,
): Line | null {
  const pos = positions?.find((p) => p.market === market);
  if (
    walk?.is === 'not yet' &&
    walk.fix?.do === 'protect' &&
    walk.fix.market === market &&
    isDec(walk.fix.stop) &&
    (walk.tighten?.length || walk.fixLoss)
  ) {
    return {
      id: `ask:${market}:stop`,
      moment: 'leave',
      words,
      button: buttonOverride ?? stopAction(true, pos?.side),
      press: walk.fix,
      stake: walk.fixLoss ?? '0',
      until: null,
      market,
    };
  }
  const danger = dangers?.find((d) => !d.draft && d.market === market && (d.kind === 'no stop' || d.kind === 'late stop'));
  const listed = markets?.find((m) => m.id === market);
  const bareOpen = Boolean(pos && coverOf(pos).is === 'none' && (!listed || listed.open));
  const jointStop =
    danger?.kind !== 'late stop' && bareOpen ? (walk?.stops?.[market] ?? sharedStops?.[market] ?? walk?.named?.[market] ?? null) : null;
  const baseFix =
    jointStop !== null
      ? ({ do: 'protect', market, stop: jointStop, target: 'keep' } as const)
      : (danger?.fix ?? (walk?.is === 'not yet' ? walk.fix : null));
  if (baseFix?.do !== 'protect' || baseFix.market !== market || !isDec(baseFix.stop)) return null;
  const button = buttonOverride ?? askNoStopButton(pos?.side, false, danger?.kind === 'late stop');
  let fix = baseFix;
  if (danger?.kind !== 'late stop' && jointStop === null && bareOpen && pos) {
    const tick = listed ? listed.priceStep(pos.mark) : '0.01';
    const tested = walk?.is === 'not yet' ? walk.fix : null;
    const stop = offeredStop({
      side: pos.side,
      mark: pos.mark,
      liquidation: pos.liquidation,
      room: pos.room,
      worstDay: worstDay?.[pos.market] ?? null,
      tick,
      alone: standsAlone(pos, positions ?? null),
      tested: tested?.do === 'protect' && tested.market === market ? tested.stop : null,
    });
    if (stop !== null) fix = { do: 'protect', market: pos.market, stop, target: 'keep' };
  }
  return { id: `ask:${market}:stop`, moment: 'leave', words, button, press: fix, stake: danger?.cost ?? '0', until: null, market };
}

/**
 * What a finding stands on was read before, and not now. Home's line and its amounts go on as they were through that and look like new, so for a question
 * about what can still hurt this counts more than any finding: a loss of then is no answer, and neither is "no". `safe`: it is about the safe money alone,
 * and that is known without the trades.
 */
function before(p: Plug, { intent }: Question, safe: boolean): boolean {
  if (!PICTURED.has(intent)) return false;
  const from: readonly (Live<unknown> | undefined)[] = safe
    ? [p.safeMoney?.status]
    : intent === 'liquidation'
      ? [p.positions]
      : intent === 'stops'
        ? [p.positions, p.orders]
        : [p.positions, p.orders, p.dangers];
  return from.some((one) => one?.read().is === 'old');
}

/** What the answer is made from, beside its own feed. */
function ownReads(p: Plug, { intent }: Question): readonly (Live<unknown> | undefined)[] {
  switch (intent) {
    case 'safety':
    case 'sleep':
    case 'trouble':
      return [p.positions, p.orders];
    case 'stops': // a trade can be there before the orders that protect it
      return [p.positions, p.orders];
    case 'liquidation':
      return [p.positions];
    case 'orders':
      return [p.orders, ...scheduleLists(p)];
    case 'transfers':
      return [p.money?.moves];
    case 'balance':
      return [p.account];
    case 'withdrawable':
      return [p.money ? p.money.mayLeave : p.account];
    case 'bills':
    case 'runway':
      return [p.bills];
    default:
      return [];
  }
}

function read(s: Seen, names: Shelf, q: Question): Row {
  const p = s.plug,
    now = s.now();
  const who = current(p.who);
  const facts: QuestionFacts = { now };
  let beside: BesideNow = [];
  let from: Live<unknown> | undefined,
    line: Line | null = null;
  // Until all of it is here nothing is an answer: neither "I can’t tell" nor anything that sounds like a finding about the account.
  let reads = coming(p.who),
    /** Something that a finding could still be taken back by has never answered. One that is only being refreshed takes nothing back. */
    never = false,
    /** Safe money is set, and nobody can say where it lies. */ unsure = false;
  const privateRead = who?.as === 'person' && !who.next?.wallet && p.mode !== 'watching';
  if (privateRead) {
    const a = current(p.account);
    facts.positions = current(p.positions);
    facts.orders = current(p.orders);
    const { count, doubts } = scheduledOrders(p);
    facts.running = doubts.length ? null : count;
    if (PICTURED.has(q.intent) && facts.positions?.length) {
      beside = besideOf(p, names, facts.positions);
      facts.owns = besideNames(beside);
    }
    facts.dangers = current(p.dangers);
    // What isn't known of it stands in `also` itself, so that none of these answers takes it for nothing.
    if (p.also && PICTURED.has(q.intent)) {
      facts.also = alsoNow(p.also.read());
      reads ||= facts.also.coming;
    }
    facts.equity = a?.inTrading === undefined ? accountAmount(a, 'equity') : a.inTrading;
    facts.backingEquity = behindEach(a, facts.positions ?? []);
    facts.rates = ratesEach(a, facts.positions ?? []);
    facts.apart = !!a?.together;
    facts.withdrawable = p.money ? current(p.money.mayLeave) : accountAmount(a, 'withdrawable');
    if (q.intent === 'bills' || q.intent === 'runway') {
      from = p.safeMoney?.status;
      reads ||= current(p.safeMoney?.status)?.coming === true;
      facts.cover = billCover(p, now);
      // Its offer counts what they want kept out of trading. Where that is more than the bills, it is no answer about them.
      const safe = current(p.safeMoney?.status);
      if (safe && forBills(safe)) facts.safe = safe;
    }
    if (q.intent === 'balance' && !q.trading) {
      facts.whole = wholeOf(p, now);
      reads ||= wholeComes(p);
    }
    // The account can be there before the prices its coins are counted with.
    else if (q.intent === 'balance' && facts.equity === null) reads ||= coming(p.quotes) || coming(p.holdings);
    if (q.intent === 'sold') {
      from = p.stopSold;
      facts.sold = current(p.stopSold);
    }
    if (q.intent === 'transfers') facts.moves = current(p.money?.moves);
    if (q.intent === 'safety' || q.intent === 'sleep' || q.intent === 'trouble') {
      const shared = p.lines?.now.read();
      // What a stop sold or a limit held back says nothing about what is open now.
      line = shared?.is === 'known' && shared.value && !isTold(shared.value) ? shared.value : null;
      facts.line = line;
      facts.worstDay = current(p.lines?.worstDay);
      // A program allowed to trade tomorrow affects the overnight check, not what's open right now.
      const currentBook = facts.positions && facts.orders && facts.dangers && (!shared || shared.is === 'known');
      facts.clearBook =
        q.intent === 'safety' &&
        !!currentBook &&
        facts.positions?.length === 0 &&
        facts.orders?.length === 0 &&
        facts.running === 0 &&
        facts.dangers?.length === 0 &&
        current(p.holds)?.length === 0;
      if (facts.clearBook) {
        const held = current(p.holdings);
        const owned = p.owned ? current(p.owned) : [];
        const gaps = current(p.money?.gaps);
        facts.allCash =
          held !== null &&
          owned !== null &&
          gaps !== null &&
          gaps.length === 0 &&
          held.every((h) => h.asset.toUpperCase() === 'USDC' || (isDec(h.amount) && cmp(h.amount, '0') <= 0)) &&
          owned.every((o) => isDec(o.size) && cmp(o.size, '0') <= 0);
      }
      if (!facts.clearBook) {
        const walk = p.walkAway ?? p.leaving;
        from = walk;
        if (currentBook) facts.walk = current(walk)?.walk;
        // The check of the whole account comes a moment after the summary it starts from.
        const found = current(p.walkAway);
        reads ||= found !== null && found.walk === undefined;
      }
      // The line is silent as long as what it would speak from isn't there: the safe money, the trades, or the person's own limits.
      const safe = p.safeMoney?.status;
      const worst = current(p.lines?.worstDay);
      never =
        [p.positions, p.orders, p.dangers, p.markets, p.lines?.now, p.holds, p.rest?.rules, safe].some(first) ||
        // What a trade on shared money can cost at most stands in the account.
        (facts.positions?.some((one) => one.marginMode !== 'isolated') === true && first(p.account)) ||
        current(safe)?.coming === true ||
        // What a trade could cost is told by its coin's worst day. Said by 10% first, the amount would change under the reader.
        (worst !== null && facts.positions?.some((one) => !Object.hasOwn(worst, one.market)) === true);
      reads ||= never || [p.dangers, p.lines?.now, safe].some(coming);
      const own = current(safe);
      facts.safe = own;
      let spared: ReturnType<NonNullable<typeof facts.spare>> | undefined;
      facts.spare = () => {
        if (own?.moveOffer || facts.walk?.is !== 'go') return null;
        return (spared ??= p.safeMoney?.spare?.() ?? null);
      };
      unsure = safe?.read().is === 'unknown' || (own !== null && safeUnread(own));
    }
    // Which trade is offered its stop, and at what price, comes with the dangers.
    if (q.intent === 'stops') never = first(p.dangers);
    if (q.intent === 'fees' || q.intent === 'funding' || q.intent === 'result') {
      // Funding is on the exchange's list alone, so it has its answer while the wallet's list is behind.
      const activity = p.money?.activity?.({ ...span(q, now), ...(q.intent === 'funding' ? { what: 'funding' as const } : {}) });
      from = activity;
      const value = current(activity);
      if (value && !value.gaps.length && !value.coming?.length) facts.sums = value.sums;
      // A missing network fee stands among the gaps too, and is said in plainer words.
      const behind = value?.coming?.find(isBehind);
      facts.lacks = behind ?? (value?.sums?.missingFees ? 'network fee' : (value?.gaps[0] ?? null));
      // A list that failed stands in `coming` too, and it can stay like that for as long as its service is down.
      const loads = value?.coming?.some((one) => stillLoading(one) && !isBehind(one)) ?? false;
      reads ||= loads;
      facts.pastUnread = loads ? null : (value?.coming?.find((one) => !isBehind(one)) ?? null);
      // What closed is exact by itself. The trades only say whether something is still open, and for that the last answer is good enough.
      if (q.intent === 'result') {
        const open = p.positions.read();
        if ('value' in open) facts.positions = open.value;
        reads ||= first(p.positions);
      }
    }
    reads ||= coming(from) || ownReads(p, q).some(coming);
  }
  const found = answerQuestion(q, facts),
    // The check of the whole account names the same trade as the warnings do, so a finding doesn't wait for it. An all-clear waits for everything.
    finding = found.is === 'no' || (q.intent === 'trouble' && found.market !== null),
    past = before(p, q, finding && (found.safe === true || (found.market === null && line?.moment === 'start'))),
    waits = finding ? never || past : reads,
    answer = q.intent !== 'unknown' && (waits || (unsure && found.is === 'yes')) ? answerQuestion(q, { now }) : found;
  const title =
    who?.as === 'visitor' && q.intent !== 'unknown'
      ? q.de
        ? 'Melde dich an, um dein Konto zu prüfen.'
        : 'Sign in to check your account.'
      : waits && past
        ? // It may stay like this for as long as they are offline, and "reading" would promise an answer.
          q.de
          ? 'Dein aktuelles Risiko lässt sich nicht bestätigen.'
          : 'Your current risk can’t be confirmed.'
        : waits && q.intent !== 'unknown'
          ? q.de
            ? 'Dein Konto wird gerade gelesen …'
            : 'Reading your account…'
          : sentence(answer);
  // Only an explicit press may open the exact protection Home offered. Never turn an answer into an order.
  // Home and the desk stay quiet about a trade its worst day wouldn't close. Whoever asks still gets the stop with the answer.
  const own =
    answer.is === 'no' && answer.market && line?.market !== answer.market && !answer.large
      ? stopOf(
          answer.market,
          answer.why || answer.words,
          facts,
          current(p.markets),
          current(p.lines?.stops),
          facts.walk?.is === 'not yet' && (facts.walk.fixLoss || facts.walk.tighten?.length) ? answer.todo : null,
        )
      : null;
  // Home may be speaking of something else, or was told "Later". Whoever asks still gets Money's own offer, the same one Home would make.
  const shortBy = answer.safe ? facts.safe : null;
  const moves = shortBy && (shortBy.moveOffer ?? facts.spare?.() ?? null);
  const moving: Line | null =
    moves && shortBy?.shortfall
      ? {
          id: 'start:safe-shortfall',
          moment: 'start',
          urgency: 'safe-money',
          words: answer.why,
          button: answer.todo,
          press: moves.draft,
          stake: shortBy.shortfall,
          until: null,
        }
      : null;
  const offered = answer.safe ? moving : (own ?? line);
  const press = offered?.press;
  const stop =
    offered &&
    offered.button &&
    answer.todo &&
    answer.market &&
    offered.market === answer.market &&
    press &&
    'market' in press &&
    press.market === offered.market &&
    ('open' in press
      ? press.open === 'stop'
      : press.do === 'protect' && press.target === 'keep' && press.stop !== 'none' && press.stop !== 'keep') &&
    facts.positions?.some((p) => p.market === offered.market && p.guardsRead === 'known') &&
    s.host.prepareStop
      ? offered
      : null;
  const posSide = facts.positions?.find((pos) => pos.market === answer.market)?.side;
  const isTighten = Boolean(facts.walk?.is === 'not yet' && (facts.walk.fixLoss || facts.walk.tighten?.length));
  const plainStop = askNoStopButton(posSide, q.de, own?.button?.startsWith('Move'));
  // Beside several names the answer's own button says whose stop it sets.
  const todo = !own || (!isTighten && answer.todo?.startsWith(plainStop)) ? answer.todo! : isTighten ? own.button! : plainStop;
  const acts: Act[] = stop ? [{ id: 'stop', title: todo, do: { to: 'go', run: () => s.host.prepareStop?.(stop) } }] : [];
  // When no set of stops can save the pot, offer shrinking the trade that weighs most through the one standard review.
  // Match the exact draft that `answer.todo` was built from so the review never opens a different share than the button named.
  const lineAnsweredClose =
    line !== null &&
    line.market === answer.market &&
    line.button === answer.todo &&
    line.press &&
    'do' in line.press &&
    line.press.do === 'close' &&
    line.press.market === answer.market
      ? line.press
      : null;
  const shrinkDraft =
    !stop && answer.is === 'no' && answer.todo && answer.market
      ? (lineAnsweredClose ??
        (facts.walk?.is === 'not yet' && facts.walk.fix?.do === 'close' && facts.walk.fix.market === answer.market ? facts.walk.fix : null))
      : null;
  const canShrink =
    shrinkDraft !== null &&
    isDec(shrinkDraft.share) &&
    cmp(shrinkDraft.share, '0') > 0 &&
    cmp(shrinkDraft.share, '1') <= 0 &&
    facts.positions?.some((pos) => pos.market === shrinkDraft.market);
  if (canShrink && answer.todo) {
    acts.push({ id: 'close', title: answer.todo, do: { to: 'review', draft: shrinkDraft } });
  }
  // The sentence names the one step there is, so that step can be pressed.
  if (who?.as === 'visitor' && q.intent !== 'unknown') acts.push({ id: 'in', title: q.de ? 'Anmelden' : 'Sign in', do: room(s, 'door') });
  if (q.intent === 'sold' && answer.todo) acts.push({ id: 'open', title: answer.todo, do: room(s, 'activity') });
  const large = answer.large ? answer.market : null;
  if (large && answer.todo) acts.push({ id: 'open', title: answer.todo, do: { to: 'go', run: () => s.host.open(large) } });
  // Keep Home's exact offer, including a partial move. The normal money review still requires confirmation.
  if (
    offered?.moment === 'start' &&
    urgencyOf(offered) === 'safe-money' &&
    answer.is === 'no' &&
    answer.todo &&
    press &&
    'do' in press &&
    press.do === 'move' &&
    press.from === 'trading' &&
    (press.to === 'wallet' || press.to === 'spending') &&
    press.asset === 'USDC' &&
    isDec(press.amount) &&
    cmp(press.amount, '0') > 0 &&
    p.money
  ) {
    acts.push({ id: 'review', title: answer.todo, do: sendMoney(s, press) });
  }
  // Nothing can leave now, or nobody can tell how much. What there is to know about it stands with the safe money itself.
  const { visit } = s.host;
  if (answer.safe && !moves && answer.todo && visit)
    acts.push({ id: 'open', title: answer.todo, do: { to: 'go', run: () => visit({ room: 'money', part: 'safe' }) } });
  const share = canShrink ? shrinkDraft.share : null;
  const offers = share ?? (stop && press && 'stop' in press && isDec(press.stop) ? press.stop : undefined);
  const offer = share !== null ? { ...shrinkDraft, share: null } : offers ? { ...press, stop: null } : press;
  // A button that names what the stop would cost names it anew with every price. That alone is no other offer.
  const closer = stop && facts.walk?.is === 'not yet' && facts.walk.fix?.do === 'protect' && facts.walk.fix.market === answer.market;
  const costs = closer ? facts.walk?.fixLoss : undefined;
  const says = costs ? `closer|${facts.walk?.tighten?.length ?? 1}` : todo;
  // The same stop on the same market is one offer, whichever reader it came from: the walk is often there a moment before the line Home shows.
  const means =
    `question|${q.intent}` +
    (acts.length && (offered || canShrink) ? '|' + (stop ? says : canShrink ? 'cut' : offered!.id) + '|' + JSON.stringify(offer) : '');
  // The amount the sentence brought along, where Home's own line speaks for that trade. Else both take it from the same place.
  const spoke = line && !line.unread && line.moment === 'leave' && line.market === answer.market ? line.stake : null;
  const picture = PICTURED.has(q.intent)
    ? stopsPicture(
        facts,
        { market: answer.market, stake: spoke, leads: stop !== null },
        answer.is !== 'cant tell' ? 'said' : reads ? 'reading' : 'unknown',
        false,
        beside,
      )
    : null;
  // What one press can do before they leave, where the answer's own step is only a part of it.
  const ready =
    (q.intent === 'sleep' || q.intent === 'safety') && p.mode !== 'watching' && answer.is !== 'yes' ? facts.walk?.ready : undefined;
  const leaves = ready && (!acts.length || ready.orders.length + ready.stops.length > 1) ? ready : null;
  if (leaves) {
    const { orders, stops } = leaves;
    acts.push({ id: 'leave', title: leaveTitle(leaves), do: { to: 'review', draft: { do: 'leave', orders, stops } } });
  }
  // Every trade has its stop and nothing is left to do about it: the next thing one asks, with the same picture.
  const asks =
    !acts.length && picture !== null && !picture.reading && picture.change !== null && picture.rows.every((r) => r.cover === 'whole');
  if (asks)
    acts.push({
      id: 'fall',
      title: FALLS.says(q.de),
      do: { to: 'line', text: FALLS.text },
    });
  return {
    id: 'question',
    title,
    ...(q.intent === 'sold' && { exact: true as const }),
    // What is published in the night they ask about. The answer stays what it is.
    note: (q.intent === 'sleep' && !q.de && answer === found && facts.walk?.ahead) || '',
    means: asks
      ? `${means}|fall`
      : leaves
        ? `${means}|leave|${leaves.orders.join()}|${leaves.stops.map((one) => one.market).join()}`
        : means,
    ...(offers && { offers }),
    ...(costs && { costs }),
    ...(picture && { picture }),
    word: null,
    thing: { is: 'step' },
    off: null,
    acts,
    // A silent place changes the drawn total alone, which nothing else here follows.
    from: from ?? (facts.whole !== undefined ? p.seen?.account : undefined),
  };
}

/** Questions about what stands open: the answer is drawn trade by trade. */
export const PICTURED: ReadonlySet<Question['intent']> = new Set(['safety', 'sleep', 'trouble', 'stops', 'liquidation']);

/** A question among competing transcripts also vetoes a trade, even when the primary transcript sounds imperative. */
/** A trade or an order is to be ended or turned. "Close the app" and "close everything" aren't about one of them. */
export const ENDS_ONE =
  /(?<!\p{L})(?:close|exit|cancel|flip|reverse|schlie(?:ß|ss)\p{L}*|stornier\p{L}*|streich\p{L}*|dreh\p{L}*|mach\p{L}*(?=.*(?<!\p{L})(?:zu|dicht)(?!\p{L})))\s+(?:\S+\s+){0,4}(?:trade|position|long|short|order|auftrag)(?!\p{L})/iu;
export function accountQuestion(s: Seen, names: Shelf, text: string): Row | null {
  // "What is a trailing stop" is about the word, and how their own trades stand answers something else.
  if (!questionsOn(s.plug) || !text.trim() || lostThing(text) || asksWord(text) || asksUp(text) || asksSafe(text)) return null;
  // The year's own figures answer it, and say that what is owed isn't worked out here.
  if (s.plug.money?.years && soundsLikeQuestion(text) && asksTaxes(text)) return null;
  // "Close my eth long, then I'm off to bed" asks for the closing, and how their night looks is no answer to it.
  if (!soundsLikeQuestion(text) && ENDS_ONE.test(text)) return null;
  // The whole market is no account, and what was really made elsewhere is read from an address: both have an answer of their own.
  if (asksMarkets(text) || (s.plug.real && asksRealTrades(text))) return null;
  const primary = questionOf(text);
  const unknown: Question = { intent: 'unknown', de: primary?.de ?? false, when: 'week' };
  if (s.spoken?.()) {
    for (const alt of (s.alternatives?.() ?? []).map((one) => inOurWords(one))) {
      if (alt === text) continue;
      const other = questionOf(alt);
      if (!primary && (other || soundsLikeQuestion(alt))) return read(s, names, unknown);
      if (
        primary &&
        other &&
        (other.intent !== primary.intent ||
          other.trading !== primary.trading ||
          other.when !== primary.when ||
          other.move !== primary.move ||
          other.limits !== primary.limits)
      )
        return read(s, names, unknown);
    }
  }
  // "Can I afford this?": the line asks which trade, and its card says what that one leaves.
  if (asksAfford(text) && ordinary(text, (w) => names.calls.has(w) || names.said.has(w))) return null;
  if (primary?.intent === 'unknown') return read(s, names, primary);
  if (primary && !scoped(s, names, text)) {
    const theirs = lookedAtAnswer(s.plug, names, primary, s.now());
    if (theirs) return theirs;
    // Keep exact legacy reads. Of everything they have there is one answer, and it says where it lies too.
    const all = primary.intent === 'balance' && !primary.trading;
    if (!all && ['balance', 'result', 'fees', 'funding', 'withdrawable', 'liquidation'].includes(primary.intent) && answer(s, names, text))
      return null;
    const read_ = read(s, names, primary),
      // "Is my money safe" asks about more than trades, so an account without any is no "Yes" to it.
      own =
        primary.intent === 'safety' &&
        /\b(?:money|dollars|funds|cash)\b/i.test(text) &&
        /^Yes\. (?:You have no|Nothing is)/.test(read_.title)
          ? { ...read_, title: read_.title.slice(5), note: 'Against a stranger: type “what protects my money”.' }
          : read_;
    return besideTheirs(s.plug) ? { ...own, title: `${primary.de ? 'Dein eigenes Konto' : 'Your own account'}: ${own.title}` } : own;
  }
  // "How much to buy" is what the first order's form asks, and the page that explains it stands in the list.
  if (
    soundsLikeQuestion(text) &&
    !manualSays(text) &&
    /\b(buy|sell|long|short|close|reduce|flip|flatten|halve|reverse|dump|swap|convert|pay|exit|bid|move|withdraw|transfer|send|cancel|set|add|kauf\w*|verkauf\w*|schlie\w*|sende\w*|stornier\w*)\b/i.test(
      text,
    ) &&
    !/^what if\b/i.test(text) &&
    !answer(s, names, text)
  )
    return read(s, names, unknown);
  return null;
}
