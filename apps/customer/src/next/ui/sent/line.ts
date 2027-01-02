/**
 * What became of an order, in one line: what was bought and at what price, the stop, and what it loses there. Worked out from the same evidence as the receipt
 * in full (`judged.ts`), so the two never say different things.
 */
import { answersTo } from '../../base/answer-to.ts';
import { answered, describe } from '../../base/command/words.ts';
import { cmp, sub } from '../../base/dec.ts';
import { dollars } from '../../base/dollars.ts';
import { atExitFromEntry } from '../../base/exits.ts';
import { NOT_YET } from '../../base/known.ts';
import type { Draft, Market, Outcome, Plug, Reviewed, Trade } from '../../plug.ts';
import { everyTrade } from '../columns/kit.tsx';
import { closed as closes, endedBy, whyOf } from '../columns/made.ts';
import { base, cash, makes, price, units, useFeed, val } from '../desk/core.tsx';
import { toldOf } from '../desk/told.ts';
import { bareAfter, useJudged, type Judged } from './judged.ts';
import { FINE, LATE, NO_STOP, PART, REFUSED, UNCONFIRMED, type Line, type Sent } from './sent.ts';

type Fact = Line['facts'][number];
type Done = Extract<Judged, { is: 'yes' }>;
const said = (words: string, tone?: Fact['tone']): Fact => ({ words, ...(tone ? { tone } : {}) });
const toneOf = (amount: string): Fact['tone'] => (cmp(amount, '0') < 0 ? 'neg' : cmp(amount, '0') > 0 ? 'pos' : undefined);
const sentence = (words: string): string => (/[.!?…]$/.test(words) ? words : `${words}.`);

/** To be reviewed again. The worst price of a market order belonged to the press that sent it. */
function anew(d: Draft): Draft {
  if (d.do !== 'open' || d.kind !== 'market') return d;
  const { price: _price, ...rest } = d;
  return rest;
}
/** "Buy 3.31 SOL": which order it is, for a line that can't say what it did. */
export function orderName({ draft: d, preview: v }: Pick<Reviewed, 'draft' | 'preview'>, markets: readonly Market[] | undefined): string {
  if (d.do === 'open' || d.do === 'close')
    return [d.do === 'close' ? 'Close' : d.side === 'long' ? 'Buy' : 'Sell', v.size && units(v.size), base(d.market)]
      .filter(Boolean)
      .join(' ');
  return describe(d, new Map((markets ?? []).map((m) => [m.id, m])), (m) => m.base).title;
}
/** The stop that is missing, and the one press that asks for it again. */
const noStop = (market: string, stop: string, facts: readonly Fact[], head: string): Line => ({
  is: 'bad',
  rank: NO_STOP,
  head,
  facts,
  next: { words: `Set ${price(stop)} again`, draft: { do: 'protect', market, stop, target: 'keep' } },
});

/** The stop of the open trade, and what the trade makes there. */
function stopFacts({ d, pos, status, checked, parted, reads, over, waiting, nothing, ended, out }: Done): Fact[] {
  if ((over && !waiting) || ended) return [said('Closed since')];
  if (nothing || !pos) return reads ? [said('SL checking…')] : [];
  const whole =
    d.do === 'open' && cmp(pos.size, out.filled) !== 0 ? [said(`${pos.side === 'long' ? 'Long' : 'Short'} ${units(pos.size)}`)] : [];
  if (checked && status?.trigger) {
    const there = atExitFromEntry(pos.stop);
    return [...whole, said(`SL ${price(status.trigger)}`), ...(there === null ? [] : [said(makes(there), toneOf(there))])];
  }
  if (parted && status) return [...whole, said(status.status)];
  if (reads) return [...whole, said('SL checking…')];
  return [...whole, said(status?.status ?? 'SL unconfirmed', 'warn')];
}
/**
 * What filled is open, and the stop that was asked for isn't there or isn't where it was asked for. Nothing matters more. `short`: what didn't go through
 * besides, which then is the head, so that neither is lost behind the other.
 */
function stopMissing(j: Done, market: string, did: string, short: readonly Fact[] | null): Line | null {
  const line = bareLine(j, market, did);
  return line && short ? { ...line, head: did, facts: [said(line.head, 'neg'), ...short], part: true } : line;
}
function bareLine({ pos, fresh, status, asked, missing, reads, covers, over, ended }: Done, market: string, did: string): Line | null {
  if (!missing || reads || !asked) return null;
  const b = base(market);
  if (!pos)
    return over || ended
      ? null
      : {
          is: 'bad',
          rank: NO_STOP,
          head: `${b} stop loss unconfirmed`,
          facts: [said(did), said(fresh ? 'The position isn’t listed.' : 'Positions can’t be read right now.')],
        };
  if (!covers && !over && !ended) {
    const how = status?.none
      ? `${b} has no stop loss`
      : status?.uncovered
        ? `${units(status.uncovered)} of ${units(pos.size)} ${b} has no stop loss`
        : `${b} stop loss: ${(status?.status ?? 'unconfirmed').toLowerCase()}`;
    return noStop(market, asked, [said(did), said(`${units(pos.size)} ${pos.side} open`)], how);
  }
  // It is covered, and not where they asked: another stop stood there already.
  return covers && status?.trigger && cmp(status.trigger, asked) !== 0
    ? noStop(market, asked, [said(did)], `${b} stop loss stands at ${price(status.trigger)}, not at ${price(asked)}`)
    : null;
}
function tradeLine(j: Done, sent: Sent, markets: readonly Market[] | undefined, trades: readonly Trade[] | undefined): Line {
  const { d, out, pos, ownStop, asked, made, filled, requested, partial, rest, reads, nothing, became, waitingStop } = j,
    { early, looks, orders, title, cancelled } = j,
    { sealed } = sent;
  if (d.do !== 'open' && d.do !== 'close' && d.do !== 'flip') return { is: 'good', rank: FINE, head: title, facts: [] };
  const b = base(d.market),
    /** Read since it was sent. Only then is an order that isn't there really gone. */ listed =
      orders.is === 'known' && orders.at >= sent.since,
    buys = d.do === 'open' && d.side === 'long',
    at = out.price ? ` at ${price(out.price)}` : '';
  if (d.do !== 'flip' && !filled) {
    const resting = `${orderName(sealed, undefined)}${d.price ? ` at ${price(d.price)}` : ''}`;
    if (cancelled === 'own') return { is: 'good', rank: FINE, head: `Cancelled: ${resting}`, facts: [] };
    if (cancelled === 'reads') return { is: 'reads', rank: FINE, head: `Cancelled: ${resting}`, facts: [said('Checking fill…')] };
    // Not by them on this page: it stays until they have seen it, with the reason where the exchange gives one.
    if (cancelled === 'ended')
      return { is: 'bad', rank: PART, head: `Cancelled: ${resting}`, facts: made.record?.why ? [said(sentence(made.record.why))] : [] };
    if (rest || (d.kind === 'limit' && early))
      return {
        is: rest ? 'good' : 'reads',
        rank: FINE,
        head: `${d.do === 'open' && d.when ? 'Stop entry placed' : 'Placed'}: ${resting}`,
        facts: ownStop
          ? [said(`SL ${price(ownStop)} ${waitingStop || !rest ? 'on fill' : 'with it'}`)]
          : d.do === 'open' && asked
            ? [said('No SL on this order', 'warn')]
            : [],
      };
    if (looks) return { is: 'reads', rank: FINE, head: `${orderName(sealed, undefined)}: checking the fill…`, facts: [] };
    return {
      is: 'bad',
      rank: UNCONFIRMED,
      head: `${orderName(sealed, undefined)}: fill unconfirmed`,
      facts: [
        said(
          !listed
            ? 'Open orders can’t be read right now.'
            : d.kind === 'limit'
              ? 'It isn’t in Open orders any more.'
              : 'Nothing is known to have filled.',
        ),
      ],
      next: { words: 'Open orders', open: 'orders' },
    };
  }
  const did =
    d.do === 'flip'
      ? pos
        ? `${pos.side === 'long' ? 'Long' : 'Short'} ${units(pos.size)} ${b} open at ${price(pos.entry)}`
        : `${b} reversed`
      : `${d.do === 'close' ? 'Closed' : buys ? 'Bought' : 'Sold'} ${units(out.filled)}${partial ? ` of ${units(requested)}` : ''} ${b}${at}`;
  const opens = (d.do === 'open' && sealed.preview.effect !== 'closes' && became !== 'smaller' && became !== 'closed') || d.do === 'flip',
    brought =
      made.record && closes(made.record) && made.amount !== null
        ? [
            said(`${made.whole ? 'Net PnL' : 'Realized PnL'} ${cash(made.amount, true)}`, toneOf(made.amount)),
            ...(made.whole ? whyOf(endedBy(made.record, d.market, trades)).map((x) => said(`${x.name} ${x.says}`)) : []),
          ]
        : [],
    left = d.do === 'close' && out.left ? [said(`${units(out.left.size)} ${out.left.side} left`)] : [],
    coin = markets?.find((m) => m.id === d.market)?.kind === 'spot',
    exits = !opens ? [] : coin ? (asked ? [said(`SL ${price(asked)}`)] : []) : stopFacts(j);
  // A coin that was bought is no trade: what its stop covers is read with what they own, and here only the answer says whether it was taken.
  if (coin && opens && asked && !out.protected && !early)
    return {
      is: 'bad',
      rank: NO_STOP,
      head: `${b} stop loss unconfirmed`,
      facts: [said(did)],
      next: { words: 'Open orders', open: 'orders' },
    };
  if (nothing)
    return {
      is: 'bad',
      rank: UNCONFIRMED,
      head: `${b} closed, the new side didn’t open`,
      facts: brought,
      next: { words: 'Open orders', open: 'orders' },
    };
  const open = partial ? sub(requested!, out.filled) : '0',
    read = listed && !early;
  // A market order never waits: what didn't fill is gone.
  const rests =
    d.do === 'flip' || !partial
      ? ''
      : rest
        ? `${units(open)} still waits${d.price ? ` at ${price(d.price)}` : ''}`
        : d.kind !== 'limit' || read
          ? `${units(open)} not filled${d.kind === 'market' && d.price ? `: the price went past ${price(d.price)}` : ''}`
          : 'The rest is being checked…';
  // What waits can still fill or be cancelled. What a market order didn't fill is gone for good.
  const kept = partial && d.do !== 'flip' && d.kind !== 'limit' && !rest ? { kept: { head: did, facts: [said(rests, 'warn')] } } : {};
  const bare = opens && !coin ? stopMissing(j, d.market, did, rests ? [said(rests, 'warn')] : null) : null;
  if (bare) return { ...bare, ...kept };
  if (partial && d.do !== 'flip') {
    const again = !rest && d.do === 'open' && d.kind !== 'limit' && !d.spread;
    return {
      is: 'bad',
      rank: PART,
      head: did,
      facts: [said(rests, 'warn'), ...brought, ...left, ...exits],
      ...kept,
      ...(again
        ? { next: { words: `Review ${units(open)} more`, draft: anew({ ...d, size: { in: 'base' as const, amount: open } }) } }
        : rest
          ? { next: { words: 'Open orders', open: 'orders' as const } }
          : {}),
    };
  }
  return { is: reads && opens ? 'reads' : 'good', rank: FINE, head: did, facts: [...brought, ...left, ...exits] };
}
/** A stop, an order or a setting that was changed. */
function changeLine(j: Done, one: Sent, markets: readonly Market[] | undefined): Line {
  const { d, out, pos, asked, status, reads, missing, covers, coinStop, market, checked } = j,
    b = market ? base(market) : '',
    good = (head: string, facts: readonly Fact[] = []): Line => ({
      is: reads && d.do === 'protect' ? 'reads' : 'good',
      rank: FINE,
      head,
      facts,
    });
  switch (d.do) {
    case 'protect': {
      if (coinStop) return good(d.stop === 'none' ? `${b} stop loss removed` : j.title);
      if (missing && !reads && pos && asked && !covers)
        return noStop(d.market, asked, [said(`${units(pos.size)} ${pos.side} open`)], `${b} has no stop loss at ${price(asked)}`);
      if (d.stop === 'none') return good(`${b} stop loss removed`);
      return good(`${b} exits changed`, checked || reads ? stopFacts(j) : [said(status?.status ?? 'SL unconfirmed', 'warn')]);
    }
    case 'cancel':
      return good(dollars(one.sealed.words.replace(/^Cancel /, 'Cancelled: ')));
    case 'margin':
      return good(`${b} margin ${d.change === 'add' ? 'added' : 'taken out'}`, [said(cash(out.took ?? d.amount))]);
    case 'leverage':
      return good(`${b} leverage ${units(d.leverage)}×`, [said(d.marginMode)]);
    case 'change order':
      return good('Order changed', [said(dollars(one.sealed.words))]);
    default: {
      const became = dollars(
        answered(
          d,
          out,
          markets?.find((m) => m.id === market),
        ),
      );
      // Several orders into one trade: what filled at once is open, and needs its stop like any other. One that wasn't placed stays its own news.
      const bare = d.do === 'ladder' ? stopMissing(j, d.market, became, out.parts?.some((r) => r.state !== 'done') ? [] : null) : null;
      return bare ?? good(became);
    }
  }
}
const PARTS: readonly string[] = ['ladder', 'move orders', 'cancel', 'protect all'];
export function useLine(p: Plug, one: Sent): Line {
  const j = useJudged(p, one),
    told = val(useFeed(toldOf(p))),
    markets = val(useFeed(p.markets ?? NOT_YET)),
    trades = val(useFeed((one.sealed.draft.do === 'close' ? everyTrade(p) : undefined) ?? NOT_YET)),
    { out, sealed } = one;
  if (one.waits) return { is: 'reads', rank: FINE, head: `${orderName(sealed, markets)}: sent, waiting for the exchange…`, facts: [] };
  if (j.is === 'no') return notDone(out, sealed, markets, told);
  const d: Draft = j.d;
  if (d.do === 'open' && d.spread)
    return { is: 'good', rank: FINE, head: `Spread order received: ${orderName(sealed, markets)} over ${d.spread.minutes} min`, facts: [] };
  const bare = one.brought && bareAfter(j, one.brought);
  if (bare) return noStop(bare.mine.market, bare.stop, [said(sentence(bare.words))], `${base(bare.mine.market)} has no stop loss`);
  const line = d.do === 'open' || d.do === 'close' || d.do === 'flip' ? tradeLine(j, one, markets, trades) : changeLine(j, one, markets);
  // What didn't go through stands before what did, and a missing stop before both.
  const open = (j.out.parts ?? []).flatMap((r) => (r.state === 'done' ? [] : [{ r, end: j.endOf(r) }])),
    wrong = open.filter(({ end }) => !(end?.reached && end.whole));
  if (!wrong.length || line.rank === NO_STOP) return line;
  const never = d.do === 'ladder' ? wrong.filter(({ r }) => r.state === 'refused' && r.placed === false) : [],
    kept = never.length
      ? { head: orderName(sealed, markets), facts: never.map(({ r }) => said(dollars(sentence(r.words)), 'warn')) }
      : line.kept;
  const lost = wrong.some(({ r, end }) => r.state === 'unanswered' && !end);
  return {
    is: j.early && !lost && j.reads ? 'reads' : 'bad',
    rank: lost ? UNCONFIRMED : PART,
    head: PARTS.includes(d.do)
      ? dollars(
          answered(
            d,
            j.out,
            markets?.find((m) => m.id === j.market),
          ),
        )
      : line.head,
    facts: [...wrong.map(({ r, end }) => said(dollars(sentence(end?.words ?? r.words)), 'warn')), ...line.facts],
    next: { words: 'Open orders', open: 'orders' },
    told: wrong.flatMap(({ end }) => end ?? []),
    ...(kept ? { kept } : {}),
  };
}
function notDone(out: Outcome, sealed: Reviewed, markets: readonly Market[] | undefined, all: Parameters<typeof answersTo>[1]): Line {
  const name = orderName(sealed, markets);
  if (out.result === 'refused') {
    const no = { head: `${name}: ${LATE.has(out.code) ? 'not sent' : 'declined'}`, facts: [said(dollars(out.words))] };
    return {
      is: 'bad',
      rank: REFUSED,
      ...no,
      kept: no,
      next: { words: 'Review again', draft: anew(sealed.draft) },
    };
  }
  const late = out.result === 'unanswered' ? answersTo(out.presses, all) : undefined,
    rest = out.result === 'unanswered' && out.atOnce ? [said(dollars(out.atOnce), 'warn')] : [];
  if (late) {
    const head = dollars(late.map((one) => one.words).join(' ')),
      none = !late.some((one) => one.reached);
    return {
      is: late.every((one) => one.whole) && !rest.length ? 'good' : 'bad',
      rank: late.every((one) => one.whole) && !rest.length ? FINE : none ? REFUSED : UNCONFIRMED,
      head,
      facts: rest,
      ...(none ? { kept: { head, facts: [] } } : {}),
      told: late,
      ...(none ? { next: { words: 'Review again', draft: anew(sealed.draft) } } : {}),
    };
  }
  return {
    is: 'bad',
    rank: UNCONFIRMED,
    head: `${name}: no answer from the exchange yet`,
    facts: [said('It may be open. Don’t send it again.'), ...rest],
    next: { words: 'Open orders', open: 'orders' },
  };
}
