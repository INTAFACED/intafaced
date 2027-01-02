/** The review on the phone. What stands here is fixed by the engine; the thumb holds the button until it fills, and it is sent once. */
import { Fragment, useRef, useState, type JSX, type ReactNode } from 'react';
import {
  STOP_SAYS,
  STOP_WARNING,
  marketReview,
  reviewLine,
  orderSummary,
  aheadAt,
  endsAt,
  sinceAt,
  reviewStop,
  targetOf,
} from '../../base/exits.ts';
import { exitsOf } from '../../base/exits-of.ts';
import { slipSaid } from '../../base/slippage.ts';
import { draftExitSide, stopCap, stopNoun } from '../../base/stop-words.ts';
import { missingSays, worthName } from '../../base/aside.ts';
import { cmp, neg } from '../../base/dec.ts';
import { whatGoes } from '../../base/reviews.ts';
import { NO_SHORT, shownOpenSums, shownShort } from '../../base/dollars.ts';
import { oneLineOn } from '../../base/one-line.ts';
import { sentBeside } from '../../base/use-smaller-next.ts';
import { useChecklist } from '../../base/use-checklist.ts';
import { useResized } from '../../base/use-resized.ts';
import { openReview } from '../../base/warm-review.ts';
import { Hold } from '../glass/hold.tsx';
import { ANSWERS_MS, countHand, goesSmall, ON_ITS_WAY, waitsSmall } from '../sent/by-hand.ts';
import { broughtBy, scopeOf, sentOf, sideOf } from '../sent/sent.ts';
import type { Dec, Draft, Refused, Reviewed } from '../../plug.ts';
import type { MoneyDraft, MoneyReviewed, SaleAsk, SaleReviewed } from '../../plug/money.ts';
import { Face, Sign, plain, useKnown, useMarket, usePlug, type Step } from '../columns/kit.tsx';
import { useAsset, useDraftMarket, useStep } from '../columns/pieces.tsx';
import { cash, many, priced, tone } from '../columns/figure.ts';
import { Affords } from '../columns/afford.tsx';
import { Checklist, TICK_FIRST } from '../columns/checklist.tsx';
import { personAt } from '../columns/called.tsx';
import { marginRows } from '../columns/margin.ts';
import { isOut } from '../columns/can-pay.ts';
import { amountIs, useAsked, useFirst, waitsFor } from '../columns/money-asked.ts';
import { useMust } from '../columns/must.ts';
import { takesAway } from '../columns/waiting.ts';
import { Goes, Tells, useWalkNow } from '../columns/walk.tsx';
import { DangerWords, useDanger } from '../columns/danger.tsx';
import {
  GOING,
  NOT_READY,
  arrives,
  draftTitle,
  notYet,
  pending,
  useShifts,
  entryReview,
  priceIs,
  sendReviewed,
  soldPage,
  useCuts,
  useFigures,
  Anew,
  useReview,
  useWatchBook,
  type Going,
} from '../columns/sure.tsx';
import { baseOf, known } from '../columns/trail.ts';
import { sign } from '../glass/signs.ts';
import { lies } from '../glass/sums.tsx';
import { feeSays, lasts, NOT_NOW, reviewSays, riskSays, stepSays, useBroughtBy } from '../pay/brought.ts';
import { carried } from '../../base/carried.ts';
import { feeAhead } from '../columns/outcome.ts';
import { costs, exact, gets, makes, afterwards } from './cents.ts';
import { InReplay } from './forms.tsx';
import { AllFigures, useFirstReview } from '../columns/first-review.tsx';
import { afterLift, useOpens } from './opens.ts';
import { useStill } from '../columns/kept.ts';
import { useMeant } from '../columns/meant.ts';
import { useRaise } from '../pay/limit-words.ts';
import { useAsking, WalletAsking } from '../pay/wallet-asks.tsx';

const fact = (name: string, value: JSX.Element | string | null): JSX.Element | null =>
  value === null ? null : (
    <div className="fct">
      <span>{name}</span>
      <b>{value}</b>
    </div>
  );

/** What has to be allowed first stands where the hold would stand. */
function StepBar({ step }: { step: Step }): JSX.Element {
  const go = useMeant(step.words, false, () => void step.start(), true);
  return (
    <button key={step.words} type="button" className="go" {...go}>
      {step.words}
    </button>
  );
}
/** Under the title, from the press on. */
const SAYS = {
  checking: 'Checking price and account again',
  sending: 'On its way, no second press needed',
  sent: 'Sent',
} as const;
interface OrderAsk {
  draft: Draft;
  at: number;
  said?: string | undefined;
  beside?: Dec | undefined;
}
export const PhoneSure = (p: OrderAsk): JSX.Element => (
  <Anew>
    <Order {...p} />
  </Anew>
);
function Order({ draft: asked, at, said, beside }: OrderAsk): JSX.Element {
  /** See `Hold`. */
  const unsent = useRef(false);
  const plug = usePlug(),
    /** Made smaller here, so that it endangers nothing else. What was typed no longer says this order. */ [cut, cutTo] =
      useState<Draft | null>(null),
    draft = cut ?? asked,
    first = useStep('wallet'),
    open = useOpens(),
    market = 'market' in draft && draft.market ? draft.market : null,
    about = useDraftMarket(draft),
    m = useMarket(about),
    b = about ? baseOf(plug, about) : '',
    buys = m?.kind === 'spot' && draft.do === 'open' && draft.side === 'long';
  const [state, put] = useState<Going>('read'),
    sent = useRef<string | null>(null),
    shifts = useShifts(plug, draft),
    {
      r,
      old,
      no,
      waits,
      awake,
      retired,
      step = retired ? undefined : first,
    } = useReview<Draft, Reviewed>(draft, (d) => openReview(plug, d), state !== 'read', 0, notYet(draft, shifts(null)) ?? undefined),
    yet = pending(draft, shifts(r)),
    danger = useDanger(plug, draft, m, state !== 'read');
  const size = useResized(r, b),
    check = useChecklist(plug, draft, r?.preview ?? null, m?.kind === 'spot');
  useWatchBook(market);
  const go = (): void => {
    if (!r || !awake || check?.waits || state !== 'read' || sent.current === r.id) return;
    sent.current = r.id;
    put('checking');
    navigator.vibrate?.(12);
    const scope = scopeOf(plug),
      beforeSide = sideOf(plug, r.draft),
      brought = broughtBy(plug, r.draft);
    let waits: ReturnType<typeof setTimeout> | undefined,
      moved = false;
    /** It has left, so nothing here can change it: the wait for a slow answer goes on in the row, and the phone is free. */
    const goesOn = (): void => {
      if (scope === '' || scope !== scopeOf(plug) || !waitsSmall(plug, r.draft)) return;
      moved = true;
      const now = Date.now();
      sentOf(plug).add({
        id: r.id,
        scope,
        sealed: r,
        out: ON_ITS_WAY,
        since: now - ANSWERS_MS,
        heard: now,
        beforeSide,
        brought,
        waits: true,
      });
      open({ k: 'done', draft: r.draft, out: ON_ITS_WAY, words: title, scope, quiet: true }, at);
    };
    sendReviewed(
      plug,
      r,
      market,
      cut ? undefined : said,
      title,
      () => {
        put('sending');
        waits = setTimeout(goesOn, ANSWERS_MS);
      },
      (out, words, d, times) => {
        clearTimeout(waits);
        put('sent');
        const here = scope === scopeOf(plug);
        if (beside && out.result === 'accepted') sentBeside(plug, beside, d, r.preview.value);
        // In a replay it stands on the chart behind this, and nothing went anywhere that a receipt could tell of.
        if (plug.replayAt !== undefined && out.result === 'accepted') {
          afterLift(() => open(null, -1));
          return;
        }
        // Only to the account that sent it: in another one its page says so.
        const quiet = moved || (scope !== '' && here && goesSmall(plug, d, out));
        if (here) countHand(plug, d, out);
        if (quiet) sentOf(plug).add({ id: r.id, scope, sealed: r, out, ...times, beforeSide, brought });
        if (!moved) afterLift(() => open({ k: 'done', draft: d, out, words, ...times, scope, ...(quiet ? { quiet } : {}) }, at));
      },
    );
  };
  const v = useFigures(draft, { r, no, step, retired }),
    easy = useFirstReview(plug, draft, m, v),
    /** What they have to allow once: no fault of this order. */ allow = easy && step ? no : null,
    sums = shownOpenSums(v),
    was = shownShort(v?.before ?? NO_SHORT),
    own = v ? marginRows(m, v) : null,
    summary = r && !old ? marketReview(r) : null,
    details = r && !old ? orderSummary(r) : null,
    reversal = !!details && draft.do === 'flip',
    stop = reviewStop(draft, v, !!summary),
    target = targetOf(v),
    far = aheadAt(v, 'stop'),
    near = aheadAt(v, 'target'),
    past = { stop: sinceAt(v, 'stop'), target: sinceAt(v, 'target') },
    openPos = useKnown(plug.positions)?.find((p) => p.market === market),
    stopSide = draftExitSide(draft, openPos?.side, m?.kind === 'spot'),
    ends = endsAt(v, (x) => priced(m, x)),
    cuts = useCuts(draft, v, m?.kind === 'spot'),
    entry = entryReview(draft, m, b, cuts),
    title = cuts ?? draftTitle(whatGoes(draft, v), b, m?.kind === 'spot', (one) => baseOf(plug, one), shifts(r), v),
    red = draft.do === 'cancel' || draft.do === 'close all' || draft.do === 'close' || (draft.do === 'protect' && draft.stop === 'none');
  const says = easy?.title ?? title;
  const figures = (
    <>
      {v ? (
        <div className="facts">
          {details &&
            draft.do === 'ladder' &&
            v.rungs?.map((rung, i) => (
              <Fragment key={rung.price}>{fact(`Limit ${i + 1} · ${priced(m, rung.price)}`, `${many(rung.size, 8)} ${b}`)}</Fragment>
            ))}
          {details?.rows.map(([name, value]) => (
            <Fragment key={name}>{fact(name, plain(value))}</Fragment>
          ))}
          {!summary && !details && v.size && draft.do !== 'cancel' && (draft.do !== 'protect' || m?.kind === 'spot')
            ? fact(draft.do === 'protect' ? 'It sells' : 'Size', `${many(v.size, 8)} ${b}`)
            : null}
          {v.value && draft.do !== 'protect' && draft.do !== 'cancel' ? fact('Order value', buys ? costs(v.value) : cash(v.value)) : null}
          {!reversal && v.price && draft.do !== 'protect' && draft.do !== 'change order'
            ? fact(priceIs(draft, v), priced(m, v.price))
            : null}
          {!reversal && !(summary && stop.other) && v.worst && draft.do !== 'protect'
            ? fact('Worst price', [priced(m, v.worst), slipSaid(v)].filter(Boolean).join(' · '))
            : null}
          {v.earns
            ? fact(
                details ? (v.earns.whole ? 'Est. net PnL' : 'Est. PnL after close fee') : 'It brings',
                <span className={tone(v.earns.amount)}>{makes(v.earns.amount)}</span>,
              )
            : null}
          {summary ? fact('Leverage', summary.leverage) : null}
          {v.fee ? fact(summary || details ? 'Est. fee' : 'Fee', costs(v.fee)) : null}
          {v.arrives ? fact('You get', arrives(v.arrives)) : null}
          {reversal
            ? null
            : stop.at
              ? fact(
                  summary
                    ? `Stop loss ${priced(m, stop.at)} · Est. loss`
                    : far
                      ? STOP_SAYS.ahead('stop', priced(m, stop.at), stopSide)
                      : STOP_SAYS.at(priced(m, stop.at), stopSide),
                  <span className={tone(stop.makes)}>{makes(stop.makes)}</span>,
                )
              : exitsOf(v) && draft.do !== 'cancel' && m?.kind !== 'spot'
                ? fact(stopSide ? stopCap(stopSide) : 'Stop loss', <span className="warn">none, all of it can go</span>)
                : null}
          {past.stop ? fact(STOP_SAYS.since, <span className={tone(past.stop)}>{makes(past.stop)}</span>) : null}
          {!reversal && stop.other
            ? fact(stop.other.label(priced(m, stop.other.price)), <span className={tone(stop.other.makes)}>{makes(stop.other.makes)}</span>)
            : null}
          {!reversal && stop.reach
            ? fact(
                summary
                  ? `If SL fills at ${priced(m, stop.reach.price)}`
                  : STOP_SAYS.reach(stop.reach, priced(m, stop.reach.price), stopSide),
                <span className={tone(stop.reach.makes)}>{makes(stop.reach.makes)}</span>,
              )
            : null}
          {stop.whole
            ? fact(
                `The whole trade at its ${stopSide ? `${stopNoun(stopSide)}es` : 'stop losses'}`,
                <span className={tone(stop.whole)}>{makes(stop.whole)}</span>,
              )
            : null}
          {v.targets?.map((one) => (
            <Fragment key={one.at}>
              {fact(
                `${many(one.size, 8)} ${m?.base ?? ''} at ${priced(m, one.at)}${one.ahead ? ', from now' : ''}`,
                one.makes === null ? 'Unknown' : <span className={tone(one.makes)}>{makes(one.makes)}</span>,
              )}
            </Fragment>
          ))}
          {v.targets && target.makes !== null
            ? fact(
                near ? 'At all take profits, estimated from now' : 'At all take profits',
                <span className={tone(target.makes)}>{makes(target.makes)}</span>,
              )
            : null}
          {!reversal && target.at && !v.targets
            ? fact(
                near ? STOP_SAYS.ahead('target', priced(m, target.at)) : `Take profit at ${priced(m, target.at)}`,
                <span className={tone(target.makes)}>{makes(target.makes)}</span>,
              )
            : null}
          {!reversal && target.limit
            ? fact(
                STOP_SAYS.limit(priced(m, target.limit.price)),
                <span className={tone(target.limit.makes)}>{makes(target.limit.makes)}</span>,
              )
            : null}
          {past.target ? fact(STOP_SAYS.since, <span className={tone(past.target)}>{makes(past.target)}</span>) : null}
          {own ? (
            <>
              <div className="fct head">
                <span>Your money</span>
                <small>now</small>
                <small>after</small>
              </div>
              {own.map(([name, was, then]) => (
                <div key={name} className="fct two">
                  <span>{name}</span>
                  <small>{was}</small>
                  <b className={was === then ? 'same' : ''}>{then}</b>
                </div>
              ))}
            </>
          ) : (
            <>
              {ends ? fact('Liq. price', ends) : null}
              <div className="fct head">
                <span>Your money</span>
                <small>now</small>
                <small>{'when' in draft && draft.when ? 'once it fills' : 'after'}</small>
              </div>
              {(
                [
                  [worthName(v, 'Equity'), was.equity, sums.equityAfter],
                  ['Available', was.free, sums.freeAfter],
                  ['Reserved', was.marginUsed, sums.marginUsedAfter],
                ] as const
              ).map(([w, a1, z]) =>
                // What the account is worth with one more coin in it isn't worked out, so that line says nothing here.
                m?.kind === 'spot' && z === null ? null : <BeforeAfter key={w} name={w} a={a1} z={z} />,
              )}
              {missingSays(v, cash) ? <p className="note warn">{missingSays(v, cash)}</p> : null}
            </>
          )}
        </div>
      ) : null}
    </>
  );
  return (
    <div className="sure">
      <div className="s-head">
        {b ? <Face of={b} share={m?.group === 'stock'} /> : <Sign of="check" />}
        <span>
          <b>{easy?.title ?? entry?.title ?? title}</b>
          <small>
            <InReplay />
            {state === 'read' ? `${yet ? `${yet}. ` : ''}Review order` : SAYS[state]}
          </small>
        </span>
      </div>
      {entry?.lead ? <p className="lead">{entry.lead}</p> : null}
      {no && !allow ? (
        <p className="lead warn">{plain(no)}</p>
      ) : (
        <p className="lead">{easy?.line ?? details?.title ?? summary?.title ?? (r && !old ? plain(reviewLine(r)) : waits)}</p>
      )}
      {r?.changed?.map((x) => (
        <p key={x} className="note warn">
          {x}
        </p>
      ))}
      {size ? <p className="note">{size}</p> : null}
      {takesAway(v) ? <p className="note warn">{takesAway(v)}</p> : null}
      {v?.problems
        // The refusal above has said this one already.
        .filter((p) => !no?.includes(p.words))
        .map((p) => (
          <p key={p.words} className="note warn">
            {plain(p.words)}
          </p>
        ))}
      <Goes as="check" asked={asked} draft={draft} v={v ?? undefined} still={state !== 'read'} to={cutTo} />
      {danger ? (
        <DangerWords
          of={danger}
          names={{ line: 'f-say impact', mark: 'f-mark', cut: 'f-cut' }}
          take={state === 'read' ? cutTo : undefined}
        />
      ) : null}
      <Affords
        plug={plug}
        draft={draft}
        v={v}
        still={state !== 'read'}
        beside={danger}
        only={easy ? 'warning' : undefined}
        className="f-say"
      />
      {easy && v ? (
        <>
          <div className="facts">
            {v.value ? fact('Order value', cash(v.value)) : null}
            {v.fee ? fact('Est. fee, ours and the exchange’s', costs(v.fee)) : null}
          </div>
          <p className="note">In a fast market the loss can be larger.</p>
          <AllFigures>
            <Affords plug={plug} draft={draft} v={v} still={state !== 'read'} beside={danger} only="quiet" className="f-say" />
            {figures}
            {summary ? <p className="note">{STOP_WARNING}</p> : null}
          </AllFigures>
        </>
      ) : (
        figures
      )}
      {details?.notes.map((line) => (
        <p className="note" key={line}>
          {plain(line)}
        </p>
      ))}
      {summary && !easy ? <p className="note">{STOP_WARNING}</p> : null}
      {check && !(no && step) ? <Checklist of={check} still={state !== 'read'} /> : null}
      <div className="hold-box nodrag">
        {allow ? <p className="first-allow">{plain(allow)}</p> : null}
        {no && step ? (
          <StepBar step={step} />
        ) : (
          <Hold
            thumb
            off={!r || !awake || !!check?.waits || state !== 'read'}
            why={state === 'read' ? (check?.waits ? `${TICK_FIRST}.` : NOT_READY) : undefined}
            unsent={state === 'read' && !check?.waits ? unsent : undefined}
            red={red}
            go={go}
          >
            {state === 'read' ? `Hold to ${says.charAt(0).toLowerCase()}${says.slice(1)}` : GOING[state]}
          </Hold>
        )}
      </div>
    </div>
  );
}
/** "Walk away": the review of what one press can do, as soon as the check knows it, or the verdict where nothing is left to do. */
export function PhoneLeave({ at }: { at: number }): JSX.Element {
  const now = useWalkNow(),
    open = useOpens();
  if (now.draft) return <PhoneSure draft={now.draft} at={at} />;
  const next = now.next;
  return (
    <div className="sure">
      <div className="s-head">
        <Sign of={now.is === 'go' ? 'check' : now.is === 'reading' ? 'clock' : 'warn'} />
        <span>
          <b>{now.title}</b>
          <small>For the next 24 hours</small>
        </span>
      </div>
      <p className={`lead${now.is === 'go' || now.is === 'reading' ? '' : ' warn'}`} role="status">
        {plain(now.line)}
      </p>
      {now.stays ? <p className="note">{plain(now.stays)}</p> : null}
      <Tells go={now.is === 'go'} as="note" />
      {next ? (
        <button type="button" className="go" onClick={() => open({ k: 'sure', draft: next.draft }, at)}>
          {next.name}
        </button>
      ) : null}
    </div>
  );
}
function BeforeAfter({ name, a, z }: { name: string; a: Dec | null; z: Dec | null }): JSX.Element {
  return (
    <div className="fct two">
      <span>{name}</span>
      <small>{cash(a)}</small>
      <b className={a === z || (a !== null && z !== null && cmp(a, z) === 0) ? 'same' : a !== null && z === null ? 'later' : ''}>
        {afterwards(a, z)}
      </b>
    </div>
  );
}

/** The sentence word for word, with the address in it as one piece that stands in one line. */
const named = (words: string, to: string): ReactNode => {
  const at = to ? words.indexOf(to) : -1;
  return at < 0 ? (
    words
  ) : (
    <>
      {words.slice(0, at)}
      <span className="to">{to}</span>
      {words.slice(at + to.length)}
    </>
  );
};
/**
 * The review of a move of money. The same rules as an order: read once, the last four of a new address typed and every named risk accepted
 * where the engine asks for them, then held until it fills. The six-digit code comes after, on the move's own page, as before.
 */
export const PhoneSureMoney = (p: { draft: MoneyDraft; at: number; shop?: true | undefined }): JSX.Element => (
  <Anew>
    <Transfer {...p} />
  </Anew>
);
function Transfer({ draft, at, shop }: { draft: MoneyDraft; at: number; shop?: true | undefined }): JSX.Element {
  /** See `Hold`. */
  const unsent = useRef(false);
  const plug = usePlug(),
    wallet = useStep('wallet'),
    money = plug.money!,
    open = useOpens(),
    safeOn = oneLineOn() && Boolean(plug.safeMoney),
    [state, put] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    once = useRef(false),
    look = useReview<MoneyDraft, MoneyReviewed>(draft, (d) => money.review(d), state !== 'read', 0),
    { r, no, awake } = look,
    // Refused for their limit: the page of a higher one, where that would let it go.
    raise = useRaise(
      no && !r && draft.do === 'send' && draft.asset === 'USDC' && draft.from === 'wallet' && draft.amount !== 'all' ? draft.amount : null,
    ),
    step = look.retired ? look.step : (wallet ?? raise),
    speech = useBroughtBy(draft),
    { say, heard } = speech,
    asks = useAsked(money, draft, r);
  useKnown(safeOn ? plug.safeMoney?.status : undefined);
  useKnown(plug.holdings);
  useAsking();
  const safeDip = safeOn ? plug.safeMoney!.checkMove(draft) : null;
  const isDip = safeDip?.is === 'dip' && safeDip.line !== null;
  const v = r?.preview,
    { waits, retry } = waitsFor(look),
    must = useMust(draft, r),
    ready = awake && must.all,
    first = useFirst(draft, !!no && !step && state === 'read', look.again);
  const who = draft.do === 'send' ? personAt(known(money.people.read()), draft.to) : null,
    title =
      draft.do === 'send'
        ? `Send to ${who?.name ?? 'this address'}`
        : draft.to === 'wallet'
          ? say('Withdraw to your wallet')
          : draft.to === 'trading'
            ? 'Move to trading'
            : 'Move to spending';
  const usd = draft.asset === 'USDC',
    sum = (x: Dec | null | undefined): string =>
      x === null || x === undefined ? '–' : usd ? speech.money(cash(x)) : `${many(x, 8)} ${draft.asset}`,
    typed = (x: Dec | null | undefined): string => (usd && x && draft.amount !== 'all' ? speech.money(exact(x)) : sum(x)),
    m = useMarket(v?.risk?.market);
  // once it is on its way, what lies there has it inside already, and it would be counted twice
  const pairs = useStill(
    [
      v?.amount ? lies(plug, draft.asset, draft.from, neg(v.amount)) : null,
      draft.do === 'move' && v?.arrives ? lies(plug, draft.asset, draft.to, v.arrives) : null,
    ],
    state !== 'read',
  );
  const go = (): void => {
    if (!r || !ready || once.current || state !== 'read') return;
    once.current = true;
    put('sending');
    fail(null);
    navigator.vibrate?.(12);
    money.send(r, must.given).then(
      (o) => {
        if (o.result === 'refused') {
          once.current = false;
          put('read');
          fail(o.words);
          return;
        }
        put('sent');
        if (draft.do === 'move' && draft.from === 'trading' && (draft.to === 'wallet' || draft.to === 'spending')) {
          plug.safeMoney?.markWinHandled();
        }
        void sign(money, o.move).finally(() => afterLift(() => open({ k: 'move', id: o.move, ...(shop ? { shop } : {}) }, at)));
      },
      () => {
        put('sent');
        fail('No response yet. It may have gone out, so it isn’t sent again. Check Activity.');
      },
    );
  };
  return (
    <div className="sure">
      <div className="s-head">
        <Sign of={draft.do === 'send' ? 'person' : 'between'} />
        <span>
          <b>{title}</b>
          <small>
            {say(state === 'sent' ? 'Sent' : state === 'sending' ? 'On its way, no second press needed' : 'Look once, then hold to send')}
          </small>
        </span>
      </div>
      {no || bad ? (
        <p className="lead warn">{heard((bad ?? no)!, NOT_NOW)}</p>
      ) : (
        <p className="lead">
          {waits
            ? heard(waits, 'One moment…')
            : speech.lang === 'en'
              ? named(plain(r!.words), draft.do === 'send' ? draft.to : '')
              : reviewSays(r!, plain(r!.words), speech)}
        </p>
      )}
      {first && !first.move ? <p className="note warn">{first.words}</p> : null}
      {r?.changed?.map((x) => (
        <p key={x} className="note warn">
          {heard(x, 'An amount changed since your review. Review it again.')}
        </p>
      ))}
      {v?.problems.map((p) => (
        <p key={p.words} className="note warn">
          {heard(plain(p.words))}
        </p>
      ))}
      {v?.keeps ? <p className="note">{v.keeps}</p> : null}
      {v ? (
        <div className="facts">
          {fact(say('Leaves'), typed(v.amount))}
          {fact(say('Fee'), feeSays(v, speech))}
          {fact(say('Arrives'), <b>{typed(v.arrives)}</b>)}
          {v.takes ? fact(say('Takes about'), lasts(v.takes, speech)) : null}
          {pairs.map((x, i) =>
            x ? (
              <div key={x.name} className="fct">
                <span>
                  {speech.lang === 'en'
                    ? x.name
                    : say(i ? 'In your wallet' : draft.from === 'spending' ? 'In Spending' : 'Your trading account')}
                </span>
                <b>
                  {sum(x.before)}
                  {x.after === null ? null : <> → {sum(x.after)}</>}
                </b>
              </div>
            ) : null,
          )}
          {v.risk?.after && m ? fact(`${m.base} liquidation moves to`, `${priced(m, v.risk.before)} → ${priced(m, v.risk.after)}`) : null}
          {draft.do === 'send' && v.way?.network ? fact('It goes as', `${v.way.asset} on ${v.way.network}`) : null}
        </div>
      ) : (
        <div className="facts">{fact(say('Leaves'), amountIs(asks.amount, typed, say('All of it')))}</div>
      )}
      {draft.do === 'send' ? <p className="s-address">{draft.to}</p> : null}
      {must.asks || must.risks.length ? (
        <div className="s-must nodrag">
          {must.asks ? (
            <label className="f-amount">
              <span>{must.asks}</span>
              <input
                value={must.four}
                maxLength={4}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="done"
                onChange={(e) => must.type(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </label>
          ) : null}
          {must.risks.map((x) => (
            <label key={x.id} className="check">
              <input type="checkbox" checked={must.agreed(x)} onChange={(e) => must.agree(x, e.target.checked)} />
              {riskSays(x, speech)}
            </label>
          ))}
        </div>
      ) : null}
      <div className="hold-box nodrag">
        <WalletAsking />
        {isDip && state === 'read' ? (
          <div className="ph-safe-dip" role="status">
            <p>{safeDip!.line!.words}</p>
            <button type="button" className="go ph-leave" onClick={() => open(null, at - 1)}>
              {safeDip!.line!.button ?? 'Cancel move'}
            </button>
          </div>
        ) : null}
        {r && state === 'read' && must.missing ? <p className="s-waits">{heard(must.missing, 'Accept the line above first.')}</p> : null}
        {retry && !bad && !(step && !r) ? (
          <button type="button" className="press s-again" onClick={() => void retry.start()}>
            {heard(retry.words)}
          </button>
        ) : null}
        {first?.move ? (
          <button type="button" className="press s-again" onClick={() => open(first.move, at)}>
            Move {exact(first.amount)} from trading first
          </button>
        ) : null}
        {first?.step ? (
          <button type="button" className="press s-again" onClick={() => void first.step!.start()}>
            {first.step.words}
          </button>
        ) : null}
        {step && !r ? (
          <StepBar step={{ ...step, words: heard(step.words) }} />
        ) : (
          <Hold
            thumb
            off={!r || !ready || state !== 'read'}
            unsent={state === 'read' && !must.missing ? unsent : undefined}
            red={draft.do === 'send'}
            duration={isDip ? safeDip!.holdMs : undefined}
            go={go}
          >
            {state === 'sending'
              ? say('Sending…')
              : state === 'sent'
                ? say('Sent')
                : draft.do === 'send'
                  ? `Hold to send ${amountIs(draft.from === 'wallet' ? carried(asks) : asks.amount, typed)}`
                  : speech.lang === 'en'
                    ? `Hold to ${isOut(draft) ? 'withdraw' : 'move'} ${amountIs(asks.amount, typed)}`
                    : asks.amount === null
                      ? say('Hold to bring all of it')
                      : say('Hold to bring {amount}', { amount: typed(asks.amount) })}
          </Hold>
        )}
      </div>
      {r?.steps.length ? (
        <div className="s-then">
          <p className="f-part">{say('What happens then')}</p>
          <ol>
            {r.steps.map((x) => (
              <li key={x}>{stepSays(plain(x), draft.from, speech)}</li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The review of a sale from the wallet: what leaves, what comes and what stays, as the engine fixed it. Held until it fills, it sells once;
 * a review older than its time is refused by the engine, said here, and read again; nothing is sold by it.
 */
export const PhoneSureSell = (p: { ask: SaleAsk; at: number }): JSX.Element => (
  <Anew>
    <Sale {...p} />
  </Anew>
);
function Sale({ ask, at }: { ask: SaleAsk; at: number }): JSX.Element {
  /** See `Hold`. */
  const unsent = useRef(false);
  const plug = usePlug(),
    sale = plug.money!.sale!,
    open = useOpens(),
    a = useAsset(ask.asset),
    m = useMarket(a?.main),
    name = a?.name ?? ask.asset;
  const [state, put] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    once = useRef<string | null>(null),
    { r, old, no, awake, step } = useReview<SaleAsk, SaleReviewed>(
      ask,
      (d) => sale.review(d) as Promise<SaleReviewed | Refused>,
      state !== 'read',
      0,
    );
  const go = (): void => {
    if (!r || !awake || state !== 'read' || once.current === r.id) return;
    once.current = r.id;
    put('sending');
    fail(null);
    navigator.vibrate?.(12);
    sale.send(r).then(
      (o) => {
        // Refused: it says why, and going back to reading asks for a fresh review. The old one can't be held again.
        if (o.result === 'refused') {
          fail(o.words);
          put('read');
          return;
        }
        put('sent');
        afterLift(() => open(soldPage(o), at));
      },
      () => {
        put('sent');
        fail('No response yet. It may be sold, so it isn’t sent again. Check Activity.');
      },
    );
  };
  const s = r?.sale,
    two = (n: string, x: string, z: string): JSX.Element => (
      <div className="fct two">
        <span>{n}</span>
        <small>{x}</small>
        <b className={x === z ? 'same' : ''}>{z}</b>
      </div>
    );
  return (
    <div className="sure">
      <div className="s-head">
        <Face of={ask.asset} />
        <span>
          <b>{`Sell ${name}`}</b>
          <small>
            {state === 'sent' ? 'Sold' : state === 'sending' ? 'On its way, no second press needed' : 'Look once, then hold to sell'}
          </small>
        </span>
      </div>
      {bad ? <p className="lead warn">{plain(bad)}</p> : null}
      {no ? (
        <p className="lead warn">{plain(no)}</p>
      ) : bad ? null : (
        <p className="lead">{r && !old ? plain(r.words) : 'Reading the price…'}</p>
      )}
      {r?.changed?.map((x) => (
        <p key={x} className="note warn">
          {x}
        </p>
      ))}
      {s?.amount ? (
        <div className="facts">
          {fact('Leaves your wallet', `${many(s.amount, 8)} ${ask.asset}`)}
          {fact('Est. fill', priced(m, s.price))}
          {fact('Worth', cash(s.value))}
          {fact('Fee', costs(s.fee))}
          {fact('You get', <b>{gets(s.gets)}</b>)}
          <div className="fct head">
            <span>Your wallet</span>
            <small>now</small>
            <small>after</small>
          </div>
          {s.dollars ? two('Dollars', cash(s.dollars.before), cash(s.dollars.after)) : null}
          {s.left ? two(ask.asset, many(s.have, 8), Number(s.left) ? many(s.left, 8) : 'none') : null}
        </div>
      ) : null}
      <p className="note">If the price falls by more than 0.5% before it goes, nothing is sold.</p>
      <div className="hold-box nodrag">
        {no && step ? (
          <StepBar step={step} />
        ) : (
          <Hold
            thumb
            off={!r || !awake || state !== 'read'}
            why={state === 'read' ? NOT_READY : undefined}
            unsent={state === 'read' ? unsent : undefined}
            go={go}
          >
            {state === 'sending'
              ? 'Selling…'
              : state === 'sent'
                ? 'Sold'
                : `Hold to sell ${s?.amount ? many(s.amount, 8) : ''} ${ask.asset}`}
          </Hold>
        )}
      </div>
    </div>
  );
}
