/** The review and the receipt. What stands here is fixed by the engine; one press sends it, once. */
import { timeWords } from './locale.ts';
import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { aheadAt, endsAt, exitsOf, sinceAt, STOP_SAYS, stopOf, targetOf, wholeAhead } from '../../base/exits.ts';
import { add, cmp, sub } from '../../base/dec.ts';
import { useNow } from '../../base/use-live.ts';
import type { Dec, Draft, MarketId, Outcome, Preview, Refused, Reviewed, Told, Underway } from '../../plug.ts';
import type { MoneyDraft, MoneyPreview, MoneyReviewed, Where } from '../../plug/money.ts';
import {
  Face,
  Fact,
  Go,
  Head,
  Part,
  Rest,
  Row,
  Sign,
  Words,
  cash,
  many,
  plain,
  priced,
  tone,
  useCol,
  useKnown,
  useMarket,
  useOpen,
  usePlug,
  useStep,
  type Step,
} from './kit.tsx';
import { useLeftOpen } from './all-ends.tsx';
import { dealAfter, trades } from './landed.ts';
import { costs, gets, makes, afterwards } from './cents.ts';
import { isOut, isUnread } from './can.ts';
import { feeAhead, sumIn } from './outcome.ts';
import { Between, Moves, Others, Soonest, Stops } from './below.tsx';
import { Prices } from './chart.tsx';
import { MadeOf } from './home.tsx';
import { personAt } from './called.tsx';
import { marginDone, marginRows } from './margin.ts';
import { topUpDone, topUpRows, topUpTitle } from './top-up.ts';
import { useMust } from './must.ts';
import { baseOf, coinOf, known, needs, type Page } from './trail.ts';
import { renew } from '../../base/use-hold.ts';
import { askReview, useOn, useWaits } from './kept.ts';
import { useHeard } from './left.ts';
import { becameOf, becameWords, closed, countsWords, turnedWords, useMade, useTurned } from './made.ts';
import { useStands } from './stands.ts';
import { GuardedNow, OrderRows, figureOf, idleTitle } from './record.tsx';

/** An order against a trade he has already, up to its size, only makes that one smaller, and says so. Read once, so the words don't turn when it has gone through. */
export function useCuts(draft: Draft, v: Preview | undefined): string | null {
  const plug = usePlug(),
    was = useRef<string | null>(null);
  if (draft.do === 'open' && v?.effect && was.current === null) {
    const b = baseOf(plug, draft.market),
      side = draft.side === 'long' ? 'short' : 'long';
    was.current = v.effect === 'shrinks' ? `Make your ${b} ${side} smaller` : v.effect === 'closes' ? `Close your ${b} ${side}` : '';
  }
  return was.current || null;
}
/** An order that waits goes through at its own price or a better one. One that goes now has the price the book gives it. */
export const priceIs = (d: Draft, v: Preview): string =>
  'kind' in d && d.kind === 'limit' && v.worst === null ? 'At this price or better' : 'Price you get';
/** What reaches him once all of a coin's order has gone through, every fee taken off. */
export const arrives = (x: NonNullable<Preview['arrives']>): string =>
  x.asset === 'USDC' ? gets(x.amount) : `${many(x.amount, 8)} ${x.asset}`;
/** Asks for the review, and asks again when its time is over, as long as nothing was sent. */
export function useReview<D, R extends { until: number; id: string }>(
  draft: D,
  ask: (d: D) => Promise<R | Refused>,
  still: boolean,
): {
  r: R | null;
  no: string | null;
  /** What to say while there is no review and no refusal. */ waits: string;
  step: Step | undefined;
  awake: boolean;
  again(): void;
} {
  const [r, set] = useState<R | null>(null),
    [no, refuse] = useState<string | null>(null),
    /** What has to be allowed first, when the refusal itself names it. */ [step, first] = useState<Step>(),
    [awake, wake] = useState(false),
    [turn, next] = useState(0),
    waits = useWaits(!r && !no),
    key = JSON.stringify(draft);
  useOn([key, turn, still], () => {
    if (still) return;
    return askReview(
      () => ask(draft),
      0,
      {
        got(x) {
          refuse(null);
          set(x);
        },
        not(words, allow) {
          refuse(words);
          first(allow);
          set(null);
        },
        again: () => next((n) => n + 1),
      },
      r?.until,
    );
  });
  // Long enough that a doubled press of Enter can't send what nobody has read.
  useEffect(() => {
    wake(false);
    if (!r) return;
    const t = setTimeout(() => wake(true), 450),
      // never under a hand that is already holding: that hold would end and send nothing
      end = renew(r.until, () => next((n) => n + 1));
    return () => {
      clearTimeout(t);
      end();
    };
  }, [r]);
  return { r, no, waits, step: no ? step : undefined, awake, again: () => next((n) => n + 1) };
}
/** What a press does to a stop and a target, on its button and on the receipt. One that is taken away is never "set", and never "stands". */
export function guarded({ stop, target }: Extract<Draft, { do: 'protect' }>): { does: string; done: string } {
  const both = stop !== 'keep' && target !== 'keep',
    what = both ? 'stop and the target' : stop !== 'keep' ? 'stop' : 'target';
  if (both && (stop === 'none') !== (target === 'none')) return { does: `Change the ${what}`, done: `Your ${what} are changed` };
  return (stop !== 'keep' ? stop : target) === 'none'
    ? { does: `Take the ${what} away`, done: `The ${what} ${both ? 'are' : 'is'} gone` }
    : { does: `Set the ${what}`, done: `Your ${what} ${both ? 'stand' : 'stands'}` };
}
/** What a close of several trades is called, on its button too: never "everything" while one of them stays. */
export function closesWhat({ only, except }: Extract<Draft, { do: 'close all' }>, name: (market: MarketId) => string): string {
  const names = (all: readonly MarketId[]): string =>
    all.length > 3
      ? `${all.length} trades`
      : all
          .map(name)
          .join(', ')
          .replace(/, ([^,]*)$/, ' and $1');
  return only ? `Close ${names(only)}` : except?.length ? `Close everything except ${names(except)}` : 'Close everything';
}
const TITLE = (d: Draft, b: string, name: (market: MarketId) => string): string => {
  switch (d.do) {
    case 'open':
      return `${d.side === 'long' ? 'Buy' : 'Short'} ${b}`;
    case 'close':
      return d.share === '1' ? `Close ${b}` : d.share === '0.5' ? `Close half of ${b}` : `Sell ${b}`;
    case 'protect':
      return guarded(d).does;
    case 'cancel':
      return d.orders === 'all' || d.orders.length > 1 ? 'Cancel the orders' : 'Cancel the order';
    case 'change order':
      return 'Change the order';
    case 'flip':
      return `Turn ${b} around`;
    case 'close all':
      return closesWhat(d, name);
    case 'leverage':
      return 'Change the leverage';
    case 'margin':
      return d.change === 'add' ? `Add margin to ${b}` : `Take margin out of ${b}`;
    case 'top up':
      return topUpTitle(d, b);
    default:
      return 'Send it';
  }
};

/** Between the press and the answer: it is checked once more, then it leaves. Until it leaves nothing is said to be sent. */
export type Going = 'read' | 'checking' | 'sending' | 'sent';
export const GOING = { checking: 'Checking…', sending: 'Sending…', sent: 'Sent' } as const;
/** Nobody stops it from here, and `left` says when it goes. */
export const leaving = (left: () => void): Underway => ({ stop: new AbortController().signal, left });
export function Sure({ draft }: { draft: Draft }): JSX.Element {
  const plug = usePlug(),
    first = useStep('wallet'),
    open = useOpen(),
    { from } = useCol(),
    [state, turn] = useState<Going>('read'),
    sent = useRef<string | null>(null);
  const market = 'market' in draft && draft.market ? draft.market : null,
    held = (useKnown(plug.positions) ?? []).find((x) => x.market === market)?.stop,
    m = useMarket(market),
    b = market ? baseOf(plug, market) : '',
    { r, no, waits, awake, step = first } = useReview<Draft, Reviewed>(draft, (d) => plug.review(d), state !== 'read');
  // An order book that nobody watched has no price to promise.
  useEffect(() => {
    if (!market) return;
    const off = [plug.book(market).watch(() => {}), plug.quote(market).watch(() => {})];
    return () => off.forEach((f) => f());
  }, [plug, market]);
  const go = (): void => {
    if (!r || !awake || state !== 'read' || sent.current === r.id) return;
    sent.current = r.id;
    turn('checking');
    const since = Date.now();
    plug
      .send(
        r,
        leaving(() => turn('sending')),
      )
      .then(
        (out) => {
          turn('sent');
          open('done', { k: 'done', draft: r.draft, out, words: r.words, since }, true);
        },
        () => {
          turn('sent');
          open(
            'done',
            {
              k: 'done',
              draft: r.draft,
              out: { result: 'unanswered', words: 'No answer yet. It may have gone out, so it isn’t sent again. Look at your orders.' },
              words: r.words,
              since,
            },
            true,
          );
        },
      );
  };
  const v = r?.preview,
    own = v ? marginRows(m, v) : null,
    tops = v ? topUpRows(draft, m, v) : null,
    stop = stopOf(v),
    target = targetOf(v),
    far = aheadAt(v, 'stop'),
    near = aheadAt(v, 'target'),
    past = { stop: sinceAt(v, 'stop'), target: sinceAt(v, 'target') },
    ends = endsAt(v, (x) => priced(m, x)),
    title = TITLE(draft, b, (one) => baseOf(plug, one)),
    red = draft.do === 'cancel' || draft.do === 'close all' || (draft.do === 'protect' && draft.stop === 'none');
  return (
    <>
      <Head
        face={b ? <Face of={b} share={m?.group === 'stock'} /> : <Sign of="check" />}
        name={title}
        sub={state === 'sent' ? 'Sent' : 'Look once, press once'}
      />
      <div className="body">
        {no ? <Words warn>{plain(no)}</Words> : <p className="lead">{r ? plain(r.words) : waits}</p>}
        {r?.changed?.map((x) => (
          <Words key={x} warn>
            {x}
          </Words>
        ))}
        {v?.removes?.length ? <Words warn>{`This takes your ${v.removes.join(' and your ')} away.`}</Words> : null}
        {v?.problems.map((p) => (
          <Words key={p.words} warn>
            {plain(p.words)}
          </Words>
        ))}
        <Go press={go} off={!r || !awake || state !== 'read'} step={no ? step : undefined} kind={red ? 'red' : ''}>
          {state === 'read' ? title : GOING[state]}
        </Go>
        {v ? (
          <>
            <Part name="What it does" />
            {v.size && draft.do !== 'protect' && draft.do !== 'cancel' ? (
              <Fact name="Size">
                {many(v.size, 8)} {b}
              </Fact>
            ) : null}
            {v.value && draft.do !== 'protect' && draft.do !== 'cancel' ? <Fact name="Worth">{cash(v.value)}</Fact> : null}
            {v.price && draft.do !== 'protect' && draft.do !== 'change order' ? (
              <Fact name={priceIs(draft, v)}>{priced(m, v.price)}</Fact>
            ) : null}
            {v.worst && draft.do !== 'protect' ? <Fact name="Never worse than">{priced(m, v.worst)}</Fact> : null}
            {v.earns ? (
              <Fact name="It brings">
                <b className={tone(v.earns.amount)}>{makes(v.earns.amount)}</b>
              </Fact>
            ) : null}
            {v.fee ? <Fact name="Fee">{costs(v.fee)}</Fact> : null}
            {v.arrives ? <Fact name="You get">{arrives(v.arrives)}</Fact> : null}
            {stop.at ? (
              <>
                <Fact name={far ? STOP_SAYS.ahead('stop', priced(m, stop.at)) : STOP_SAYS.at(priced(m, stop.at))}>
                  <span className={tone(stop.makes)}>{makes(stop.makes)}</span>
                </Fact>
                {past.stop ? (
                  <Fact name={STOP_SAYS.since}>
                    <span className={tone(past.stop)}>{makes(past.stop)}</span>
                  </Fact>
                ) : null}
                {stop.near ? (
                  <Fact name={STOP_SAYS.opened(priced(m, v.price))}>
                    <span className={tone(stop.near)}>{makes(stop.near)}</span>
                  </Fact>
                ) : null}
                {stop.reach ? (
                  <Fact name={STOP_SAYS.reach(priced(m, stop.reach.price))}>
                    <span className={tone(stop.reach.makes)}>{makes(stop.reach.makes)}</span>
                  </Fact>
                ) : null}
                {stop.whole ? (
                  <Fact name="The whole trade at its stops">
                    <span className={tone(stop.whole)}>{makes(stop.whole)}</span>
                  </Fact>
                ) : null}
              </>
            ) : exitsOf(v) && draft.do !== 'cancel' && m?.kind !== 'spot' ? (
              <Fact name="Stop">
                <span className="warn">none</span>
              </Fact>
            ) : null}
            {target.at ? (
              <Fact name={near ? STOP_SAYS.ahead('target', priced(m, target.at)) : `Target at ${priced(m, target.at)}`}>
                <span className={tone(target.makes)}>{makes(target.makes)}</span>
              </Fact>
            ) : null}
            {past.target ? (
              <Fact name={STOP_SAYS.since}>
                <span className={tone(past.target)}>{makes(past.target)}</span>
              </Fact>
            ) : null}
            {tops ? (
              tops.map(([name, value]) => (
                <Fact key={name} name={name}>
                  {value}
                </Fact>
              ))
            ) : own ? (
              <BeforeAfter said rows={own} />
            ) : (
              <>
                {ends ? <Fact name="Liquidation">{ends}</Fact> : null}
                <BeforeAfter
                  rows={(
                    [
                      ['Trading account', v.before.equity, v.after.equity],
                      ['Free to use', v.before.free, v.after.free],
                      ['Set aside', v.before.marginUsed, v.after.marginUsed],
                    ] as const
                  ).filter(
                    // What the account is worth with one more coin in it isn't worked out, so that line says nothing here.
                    ([, , z]) => m?.kind !== 'spot' || z !== null,
                  )}
                />
              </>
            )}
            {m?.kind === 'spot' ? (
              <MadeOf mine={b} still />
            ) : (
              <Stops
                now={
                  market && m?.kind === 'perp' && v.exits !== undefined && draft.do !== 'cancel' && draft.do !== 'change order'
                    ? { market, stop: v.exits?.stop ?? null, brings: wholeAhead(v, held) }
                    : undefined
                }
              />
            )}
            {draft.do === 'protect' ? <Others but={market} /> : null}
            {market && v && (from === 'swap' || from === 'trade' || from === 'order') ? (
              <Rest least={9}>
                {(rows) => (
                  <Today
                    market={market}
                    rows={rows}
                    price={v.price}
                    word={draft.do === 'open' && draft.side === 'short' ? 'You sell' : 'You buy'}
                  />
                )}
              </Rest>
            ) : null}
          </>
        ) : null}
      </div>
    </>
  );
}
/** The day so far, and where this order would stand in it. */
function Today({ market, rows, price, word }: { market: MarketId; rows: number; price: Dec | null; word: string }): JSX.Element {
  const m = useMarket(market),
    marks = useMemo(() => (price ? [{ price, word, kind: 'new' as const }] : []), [price, word]);
  return (
    <>
      <Part name="The day so far" />
      <Prices market={market} m={m} span="1D" marks={marks} height={Math.min(14, rows - 2) * 25} />
    </>
  );
}
const same = (a: Dec | null, z: Dec | null): boolean => (a === null || z === null ? a === z : cmp(a, z) === 0);
function BeforeAfter({
  rows,
  said,
}: {
  rows: readonly (readonly [string, Dec | null, Dec | null])[];
  /** They are words already. */ said?: boolean;
}): JSX.Element {
  const say = (x: Dec | null): string => (said ? (x ?? '') : cash(x));
  return (
    <>
      <div className="part">
        <span className="name">Your money</span>
        <span className="n b">now</span>
        <span className="n b">after</span>
      </div>
      {rows.map(([w, a, z]) => (
        <div key={w} className="row bare fact">
          <span className="name">{w}</span>
          <span className="n b" style={{ color: 'var(--dim)' }}>
            {say(a)}
          </span>
          <span className="n b" style={(said ? a === z : same(a, z)) ? { color: 'var(--dim)' } : { color: 'var(--fg)' }}>
            {said ? say(z) : afterwards(a, z)}
          </span>
        </div>
      ))}
    </>
  );
}

/**
 * A lost answer. The engine asks until it knows, and this page says it as soon as it does: watching it here also counts as having heard it.
 * What came back may be about a step before the order, or about one market of several, so only the engine's own sentence says what happened:
 * the heading says whether an answer is there, and never that something went through.
 * `only`: the page of one answer that is there already, which came at `since`. Others in that market are not its business, and what comes in
 * for them meanwhile must not count as heard: so it reads the list that says nothing about who read it.
 */
export function useLost(
  market: MarketId | null,
  since: number,
  only = false,
): { all: boolean; told: readonly Told[]; name: string; sub: string } {
  const plug = usePlug(),
    holds = useKnown(plug.holds),
    told = (useKnown(only ? plug.became : plug.told) ?? []).filter(
      (x) => (only ? x.at === since : x.at >= since) && (!market || x.market === market),
    ),
    waits = only ? false : !holds || holds.some((x) => (market ? x.market === market : x.since >= since)),
    all = !waits && told.length > 0;
  useHeard(told);
  return {
    all,
    told,
    name: all ? 'There is an answer now' : told.length && !market ? 'Not every answer is here yet' : 'No answer yet',
    sub: all ? timeWords(Math.max(...told.map((x) => x.at)), { hour: '2-digit', minute: '2-digit' }) : 'We are finding out',
  };
}
/**
 * One press that was several orders. A part without an answer gets it here later, from the engine, which says it once: so it is watched only then.
 * `title`: what the heading says about all of them. Null: nothing but what the press itself did.
 */
export function useParts(draft: Draft, out: Outcome, since: number | undefined) {
  const plug = usePlug(),
    open = useKnown(plug.positions),
    parts = (out.result === 'accepted' && out.parts) || [],
    lost = parts.filter((x) => x.state === 'unanswered'),
    told = (useKnown(lost.length ? plug.told : undefined) ?? []).filter((x) => x.at >= (since ?? Infinity)),
    waits = lost.filter((x) => !told.some((y) => y.market === x.market)),
    clear = parts.every((x) => x.state === 'done'),
    // A market that its review left out is in no part, only in the words of the press. So "every" is said of the trades that are open, not of the parts.
    every = clear && draft.do === 'close all' && open?.length === 0,
    several = !('market' in draft && draft.market);
  useHeard(told);
  return {
    told,
    clear,
    every,
    /** Those that still have something to say: what became of a lost one says the engine's own sentence. */
    left: parts.filter((x) => x.state !== 'unanswered' || waits.includes(x)),
    title:
      several && !clear
        ? waits.length
          ? 'Not every answer is here yet'
          : lost.length
            ? 'Every answer is here now'
            : 'Not all of it is done'
        : every
          ? 'Every trade is closed'
          : null,
  };
}
/** After "close everything": the way to what is still open, by a new review of only that. */
function CloseRest({ rest }: { rest: ReturnType<typeof useLeftOpen> }): JSX.Element | null {
  const plug = usePlug();
  return rest ? (
    <Row
      id="rest"
      to={{ k: 'sure', draft: rest }}
      face={<Sign of="check" />}
      name={`Close ${rest.only!.map((x) => baseOf(plug, x)).join(', ')}`}
    />
  ) : null;
}
export function Lost({
  market,
  words,
  since,
  only,
  children,
}: {
  market: MarketId | null;
  words: string;
  since: number;
  only?: boolean;
  children?: ReactNode;
}): JSX.Element {
  const plug = usePlug(),
    b = market ? baseOf(plug, market) : '',
    { all, told, name, sub } = useLost(market, since, only);
  return (
    <>
      <Head face={all && b ? <Face of={b} /> : <Sign of={all ? 'clock' : 'warn'} />} name={name} sub={sub} />
      <div className="body">
        <div role="status">
          {all || !words ? null : <Words warn>{plain(words)}</Words>}
          {told.map((x) => (
            <Words key={`${x.market}:${x.at}`} warn={!x.reached}>
              {plain(x.words)}
            </Words>
          ))}
        </div>
        {children}
        {plug.deal && trades(market) ? (
          <Row id="deal" to={{ k: 'deal', market, id: null }} face={<Sign of="line" />} name="This trade, from its first order on" />
        ) : null}
        {market ? <Row id="coin" to={coinOf(plug, market)} face={<Face of={b} />} name={`Look at ${b}`} /> : null}
      </div>
    </>
  );
}
export function Done({ draft, out, words, since }: { draft: Draft; out: Outcome; words: string; since?: number }): JSX.Element {
  const plug = usePlug(),
    { rows } = useCol(),
    /** When it was sent, also where this page is opened again. */ [at] = useState(since ?? Date.now()),
    market = 'market' in draft && draft.market ? draft.market : null,
    m = useMarket(market),
    b = market ? baseOf(plug, market) : '',
    p = (useKnown(plug.positions) ?? []).find((x) => x.market === market);
  useKnown(plug.dangers);
  useKnown(plug.money?.moves);
  const { told, left, clear, every, title: ofAll } = useParts(draft, out, since),
    made = useMade(draft, out),
    rest = useLeftOpen(draft, out, since),
    r = made.record;
  const deal = dealAfter(draft, out),
    turned = useTurned(draft, since),
    now = useStands(draft, out, since ?? at, made);
  if (out.result === 'unanswered')
    return (
      <Lost market={market} words={out.words} since={since ?? Infinity}>
        <CloseRest rest={rest} />
      </Lost>
    );
  if (out.result === 'refused')
    return (
      <>
        <Head face={<Sign of="warn" />} name="It didn’t go out" sub="Nothing changed" />
        <div className="body">
          <Words warn>{plain(out.words)}</Words>
          <Row id="again" to={{ k: 'sure', draft }} face={<Sign of="check" />} name="Review it again" />
          {market ? <Row id="coin" to={coinOf(plug, market)} face={<Face of={b} />} name={`Look at ${b}`} /> : null}
        </div>
      </>
    );
  /** One that waited may have filled since, so the exchange's record goes before the answer. */
  const got = r ?? { size: out.filled, price: out.price },
    filled = cmp(got.size, '0') > 0,
    buys = draft.do === 'open',
    trade = m?.kind === 'perp',
    need = needs(plug)[0],
    /** What it did to the trade in that market. Null: not known yet. */ became = trade && filled ? becameOf(draft, out, r, p) : null,
    /** It closed something, so what that made is said. */ closes =
      trade && filled && !ofAll && (r?.did ? closed(r) : draft.do === 'close' || became === 'smaller' || became === 'closed');
  /** What went through stands in the lines of the order itself, in what the engine said of it, and in what is protected now. */
  const parts = market && (filled || r) ? left.filter((x) => x.state !== 'done' || x.result) : left;
  const moved = marginDone(draft, m, p) ?? topUpDone(draft);
  const title =
    now.title ??
    ofAll ??
    moved?.title ??
    (draft.do === 'protect'
      ? guarded(draft).done
      : draft.do === 'cancel'
        ? 'Cancelled'
        : draft.do === 'change order'
          ? 'Changed'
          : filled
            ? trade && (buys || draft.do === 'close')
              ? becameWords(became, b, buys ? draft.side : '')
              : buys
                ? draft.side === 'long'
                  ? `Bought ${many(got.size, 8)} ${b}`
                  : 'Sold'
                : draft.do === 'close'
                  ? 'Sold'
                  : draft.do === 'flip'
                    ? turnedWords(became, b, clear, r)
                    : 'Done'
            : (idleTitle(r) ?? (buys || (draft.do === 'close' && draft.kind === 'limit') ? 'It waits for your price' : 'Done')));
  const next = (id: string, face: string, name: string, page: Page): JSX.Element => (
    <Row id={id} to={page} face={<Sign of={face} />} name={name} />
  );
  return (
    <>
      <Head
        face={<Sign of={clear && !now.warn ? 'check' : 'warn'} />}
        name={title}
        sub={timeWords(made.at ?? at, { hour: '2-digit', minute: '2-digit' })}
      />
      <div className="body">
        {/* What the engine said at the press is only true as long as the order still waits, and what has happened since goes before it. */}
        <div role="status">
          {now.words ? (
            <p className={`lead${now.warn ? ' warn' : ''}`}>{now.words}</p>
          ) : filled || (r?.state && r.state !== 'waits') ? null : (
            <p className="lead">{moved?.words ?? plain(words)}</p>
          )}
        </div>
        {moved?.now.map(([name, figure]) => (
          <Fact key={name} name={name}>
            {figure}
          </Fact>
        ))}
        {out.earned ? (
          <Fact name="It brought">
            <b className={tone(out.earned)}>{cash(out.earned, true)}</b>
          </Fact>
        ) : null}
        {closes && made.amount ? <Fact name={`It made, ${countsWords(made)}`}>{figureOf(made)}</Fact> : null}
        {r?.arrives?.asset === 'USDC' ? <Fact name="You got">{figureOf(made)}</Fact> : null}
        {market && (filled || r) ? <OrderRows market={market} made={made} got={got} closes={closes} as={Fact} /> : null}
        {turned && (clear || became === 'open') ? (
          <Fact name={`Your ${turned.side} made, after fees`}>
            <b className={tone(turned.result)}>{cash(turned.result, true)}</b>
          </Fact>
        ) : null}
        <div role="status">
          {told.map((x) => (
            <Words key={`${x.market}:${x.at}`} warn={!x.reached}>
              {plain(x.words)}
            </Words>
          ))}
        </div>
        {parts.map((x) =>
          // A sentence says itself what didn't happen and why: all of it, never cut off at the end of a line.
          x.state === 'refused' && /[.!]$/.test(x.words) ? (
            <Words key={`${x.market}:${x.words}`} warn>
              {plain(x.words)}
            </Words>
          ) : (
            <Fact key={`${x.market}:${x.words}`} name={plain(x.words)}>
              {x.result ? (
                <span className={tone(x.result)}>{cash(x.result, true)}</span>
              ) : x.state === 'done' ? (
                'done'
              ) : (
                <span className="warn">{x.state === 'refused' ? 'not done' : 'no answer yet'}</span>
              )}
            </Fact>
          ),
        )}
        {p && trade && !now.reads && became !== 'closed' && (filled || !buys) ? <GuardedNow market={p.market} as={Fact} /> : null}
        <CloseRest rest={rest} />
        <Others but={draft.do === 'protect' ? market : null} />
        <Part name="From here" />
        {plug.deal && deal ? next('deal', 'line', 'This trade, from its first order on', deal) : null}
        {market ? next('coin', 'chart', `Look at ${m?.name ?? b}`, coinOf(plug, market)) : null}
        {market && buys
          ? next('alert', 'bell', 'Tell me at a price', { k: 'alert', id: (coinOf(plug, market) as { id: string }).id, market })
          : null}
        {next('next', 'clock', 'What comes next', { k: 'next' })}
        {!need && now.stands && (market ? clear : every) ? <Words>Nothing else needs you. You can leave it alone.</Words> : null}
        <Soonest most={rows - 14} />
      </div>
    </>
  );
}

export function SureMoney({ draft }: { draft: MoneyDraft }): JSX.Element {
  const plug = usePlug(),
    money = plug.money!,
    open = useOpen(),
    [state, turn] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    once = useRef(false);
  const { r, no, awake } = useReview<MoneyDraft, MoneyReviewed>(draft, (d) => money.review(d), state !== 'read'),
    v = r?.preview,
    must = useMust(draft, r),
    asked = !!must.asks,
    ready = awake && must.all;
  const who = draft.do === 'send' ? personAt(known(money.people.read()), draft.to) : null,
    title =
      draft.do === 'send'
        ? `Send to ${who?.name ?? 'this address'}`
        : draft.to === 'wallet'
          ? 'Withdraw to your wallet'
          : 'Move your money';
  const go = (): void => {
    if (!r || !ready || once.current) return;
    once.current = true;
    turn('sending');
    fail(null);
    money.send(r, must.given).then(
      (o) => {
        if (o.result === 'refused') {
          once.current = false;
          turn('read');
          fail(o.words);
          return;
        }
        turn('sent');
        open('done', { k: 'move', id: o.move }, true);
      },
      () => {
        turn('sent');
        fail('No answer yet. It may have gone out, so it isn’t sent again. Look under Activity.');
      },
    );
  };
  // What is asked for comes under the fingers as soon as it is asked for.
  const ask = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const at = document.activeElement;
    if (asked && ask.current && (at === document.body || at?.closest('[data-col]') === ask.current.closest('[data-col]')))
      ask.current.focus();
  }, [asked]);
  const usd = draft.asset === 'USDC',
    // all there is changes with every price: cents until it is sent
    sum = (x: Dec | null | undefined): string =>
      x === null || x === undefined ? '–' : usd && draft.amount === 'all' ? cash(x) : sumIn(draft.asset, x);
  return (
    <>
      <Head
        face={<Sign of={draft.do === 'send' ? 'person' : 'between'} />}
        name={title}
        sub={state === 'sent' ? 'Sent' : 'Look once, press once'}
      />
      <div className="body">
        {no || bad ? <Words warn>{bad ?? no}</Words> : null}
        {no ? null : <p className="lead">{r ? plain(r.words) : 'Reading the rules…'}</p>}
        {r?.changed?.map((x) => (
          <Words key={x} warn>
            {x}
          </Words>
        ))}
        {v?.problems.map((p) => (
          <Words key={p.words} warn>
            {plain(p.words)}
          </Words>
        ))}
        {must.asks ? <Words>{`${must.asks.replace(/\.$/, '')}.`}</Words> : null}
        {must.asks ? (
          <label className="field">
            <span>Last four</span>
            <input
              ref={ask}
              data-field=""
              data-main=""
              value={must.four}
              maxLength={4}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => must.type(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.repeat) go();
              }}
            />
          </label>
        ) : null}
        {must.risks.map((x) => (
          <label key={x.id} className="check">
            <input type="checkbox" checked={must.agreed(x)} onChange={(e) => must.agree(x, e.target.checked)} />
            {x.words}
          </label>
        ))}
        <Go press={go} off={!r || !ready || state !== 'read'}>
          {state === 'sending'
            ? 'Sending…'
            : state === 'sent'
              ? 'Sent'
              : draft.do === 'send'
                ? `Send ${sum(v?.amount)}`
                : isOut(draft)
                  ? 'Withdraw it'
                  : 'Move it'}
        </Go>
        {r && state === 'read' && must.missing ? <Words>{must.missing}</Words> : null}
        {v ? (
          <>
            <Part name="What it does" />
            <Fact name="Leaves">{sum(v.amount)}</Fact>
            <Fact name="Fee">{feeAhead(v)}</Fact>
            <Fact name="Arrives">
              <b>{sum(v.arrives)}</b>
            </Fact>
            {v.takes ? <Fact name="Takes about">{v.takes < 90 ? `${v.takes} seconds` : `${Math.round(v.takes / 60)} minutes`}</Fact> : null}
            {draft.do === 'send' && v.way?.network ? <Fact name="It goes as">{`${v.way.asset} on ${v.way.network}`}</Fact> : null}
            <Dollars draft={draft} v={v} />
            <Risk v={v} />
          </>
        ) : null}
        {r?.steps.length ? (
          <>
            <Part name="Step by step" />
            {r.steps.map((x, i) => (
              <Fact key={i} name={plain(x)} />
            ))}
          </>
        ) : null}
        {draft.do === 'send' ? (
          <>
            <Part name="Where to" />
            <p className="address">{draft.to}</p>
            <Between to={draft.to} name={who?.name ?? null} />
          </>
        ) : (
          <Moves />
        )}
      </div>
    </>
  );
}
function Risk({ v }: { v: MoneyPreview }): JSX.Element | null {
  const m = useMarket(v.risk?.market);
  return v.risk?.after && m ? (
    <Fact name={`${m.base} liquidation moves to`}>{`${priced(m, v.risk.before)} → ${priced(m, v.risk.after)}`}</Fact>
  ) : null;
}
const AT: Record<Where, string> = { wallet: 'in your wallet', trading: 'in trading', spending: 'in spending' };
/**
 * What a money move does where it leaves and where it lands, one line each: "Dollars in your wallet $45,321.50 → $45,121.50".
 * The form and the review show this same line. The wallet counts only the dollars (or the coin that leaves), never the coins beside them;
 * trading counts its account as the engine has it. The fee is inside the amount, so what leaves is the amount.
 */
export function Dollars({ draft, v, form }: { draft: MoneyDraft; v: MoneyPreview | null | undefined; form?: boolean }): JSX.Element | null {
  const plug = usePlug(),
    all = useKnown(plug.holdings);
  if (!all) return null;
  const usd = draft.asset === 'USDC',
    what = usd ? 'Dollars' : draft.asset,
    sum = (x: Dec): string => (usd ? cash(x) : `${many(x, 8)} ${draft.asset}`);
  const have = (where: Where): Dec | null => {
    const lies = all.filter((h) => h.asset === draft.asset && h.where === where && !h.onItsWay);
    return !lies.length && isUnread(plug, where, draft.asset) ? null : lies.reduce<Dec>((a, h) => add(a, h.amount), '0');
  };
  const line = (where: Where, side: 'from' | 'to'): JSX.Element | null => {
    // Trading moves with every price: only the review, read once, says where it stands.
    if (where === 'trading') {
      const e = form ? null : v?.[side];
      return e ? <Fact key={side} name="Your trading account">{`${cash(e.before)} → ${cash(e.after)}`}</Fact> : null;
    }
    const before = have(where),
      moved = side === 'from' ? v?.amount : v?.arrives,
      after = moved && before ? (side === 'from' ? sub(before, moved) : add(before, moved)) : null;
    return (
      <Fact key={side} name={`${what} ${AT[where]}`}>
        {!before ? (
          'Not read'
        ) : after ? (
          <>
            {sum(before)} → <b>{sum(after)}</b>
          </>
        ) : (
          sum(before)
        )}
      </Fact>
    );
  };
  return (
    <>
      {line(draft.from, 'from')}
      {draft.do === 'move' ? line(draft.to, 'to') : null}
    </>
  );
}
export function Clock(): JSX.Element {
  return <>{timeWords(useNow(1000))}</>;
}
