/** The review, in the place of the form, and the receipt. What stands here is fixed by the engine; it is held until it fills, and it goes out once. */
import { useElsewhere } from '../account-scope.ts';
import { scopeOf } from '../sent/sent.ts';
import { Affords } from '../columns/afford.tsx';
import { Checklist, TICK_FIRST } from '../columns/checklist.tsx';
import { timeWords } from '../columns/locale.ts';
import { Fragment, useRef, useState, type JSX, type ReactNode } from 'react';
import { missingSays, worthName } from '../../base/aside.ts';
import { cmp } from '../../base/dec.ts';
import { isNotLoaded, useGoingOn } from '../../base/go-on.ts';
import { whatGoes } from '../../base/reviews.ts';
import { did } from '../../base/command/did.ts';
import { NO_SHORT, shownOpenSums, shownShort } from '../../base/dollars.ts';
import { useChecklist } from '../../base/use-checklist.ts';
import { useResized } from '../../base/use-resized.ts';
import { openReview } from '../../base/warm-review.ts';
import {
  AHEAD_FOOT,
  STOP_SAYS,
  reviewLine,
  aheadAt,
  atStop,
  endsAt,
  notSet,
  onLine,
  sinceAt,
  reviewStop,
  targetOf,
} from '../../base/exits.ts';
import { exitsOf } from '../../base/exits-of.ts';
import { slipSaid } from '../../base/slippage.ts';
import { draftExitSide, stopCap, type ExitSide } from '../../base/stop-words.ts';
import type { Dec, Draft, Outcome, Preview, Refused, Reviewed } from '../../plug.ts';
import type { SaleAsk, SaleReviewed } from '../../plug/money.ts';
import { AGAIN, useAgainAfter } from '../columns/again.ts';
import { EndNote } from '../columns/note.tsx';
import { becameOf, closed, useMade, useTurned, worthOf, type Made } from '../columns/made.ts';
import { exact, gets, makes } from '../columns/cents.ts';
import { costs, afterwards } from '../columns/cents-of.ts';
import { AllFigures, useFirstReview } from '../columns/first-review.tsx';
import { DangerWords, useDanger } from '../columns/danger.tsx';
import { useStands } from '../columns/stands.ts';
import { takesAway, useWaiting } from '../columns/waiting.ts';
import { Goes, Tells, useWalkedAway, useWalkNow } from '../columns/walk.tsx';
import { GuardSoon, GuardedNow, OrderRows, figureOf, idleTitle, stopSent, underOf } from '../columns/record.tsx';
import { useLeftOpen } from '../columns/all-ends.tsx';
import { useMarks } from '../columns/coin.tsx';
import { marginDone, marginRows } from '../columns/margin.ts';
import { Face, Sign, day, plain, useKnown, useMarket, usePlug, useSomeRead } from '../columns/kit.tsx';
import { useAsset, useDoor, useHeld, useDraftMarket, useStep } from '../columns/pieces.tsx';
import { cash, many, priced, tone } from '../columns/figure.ts';
import { dealAfter, trades } from '../columns/landed.ts';
import {
  GOING,
  NOT_READY,
  arrives,
  closesWhat,
  doneTitle,
  draftTitle,
  notYet,
  useShifts,
  entryReview,
  priceIs,
  sendReviewed,
  soldPage,
  useCuts,
  useLost,
  useParts,
  useFigures,
  Anew,
  useReview,
  useWatchBook,
  type Going,
} from '../columns/sure.tsx';
import { baseOf, coinOf, known, otherNeeds, type Page } from '../columns/trail.ts';
import { others, useShown } from './stage-lines.ts';
import { Hold } from './hold.tsx';
import { Group, Line, Press, Say, Tell, useAfter, useGoing } from './stage-parts.tsx';

const low = (t: string): string => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
const clock = (at = Date.now()): string => timeWords(at);

/** The head of a review: its one figure, and the sentence the engine wrote. */
function Lead({
  face,
  title,
  condition,
  figure,
  no,
  words,
  changed,
  children,
}: {
  face: JSX.Element;
  title: string;
  condition?: string | undefined;
  figure?: ReactNode;
  no: string | null;
  words: ReactNode;
  changed?: readonly string[] | undefined;
  children?: ReactNode;
}): JSX.Element {
  return (
    <header className="r-lead">
      <p className="r-title">
        {face}
        <b>{title}</b>
      </p>
      {figure ? <strong>{figure}</strong> : null}
      {condition ? <Say>{condition}</Say> : null}
      {no ? <Say warn>{plain(no)}</Say> : <Say>{words}</Say>}
      {changed?.map((x) => (
        <Say key={x} warn>
          {plain(x)}
        </Say>
      ))}
      {children}
    </header>
  );
}
/** Short sentences, each with its amount behind a colon. A line may end anywhere but inside an amount: a minus never stands alone. */
const Sentences = ({ of }: { of: readonly (readonly [says: string, amount?: string])[] }): JSX.Element => (
  <>
    {of.map(([says, amount], i) => (
      <Fragment key={says}>
        {`${i ? '. ' : ''}${says}${amount ? ': ' : ''}`}
        {amount ? <b>{amount}</b> : null}
      </Fragment>
    ))}
  </>
);
/** Targets that leave a part of the trade open have no sum: one says what it makes, of several each says so below. */
const partsMake = (all: NonNullable<Preview['targets']>): string => (all.length === 1 ? makes(all[0]!.makes) : `${all.length} parts`);
/** What it would do at its two ends, in the same two places as in the form. */
export function Ends({
  draft,
  v,
  m,
  spot,
  side,
  old,
  sets,
}: {
  /** The order it is about. Absent: what is left of a trade, which is open already. */ draft?: Draft | undefined;
  v: Preview;
  m: ReturnType<typeof useMarket>;
  spot?: boolean;
  side?: ExitSide | undefined;
  /** The trade is open already: what its ends bring counts from where he got in, not from now. */ old?: boolean;
  /** What is being set here. The other end may stand at the exchange already, and this one doesn't. */ sets?:
    Pick<Extract<Draft, { do: 'protect' }>, 'stop' | 'target'> | undefined;
}): JSX.Element | null {
  if (!exitsOf(v) || spot) return null;
  const stop = reviewStop(draft, v),
    target = targetOf(v),
    s = stop.at,
    t = target.at,
    far = s ? aheadAt(v, 'stop') : null,
    near = !!t && (aheadAt(v, 'target') !== null || !!v.targets?.some((one) => one.ahead)),
    past = { stop: s ? sinceAt(v, 'stop') : null, target: t ? sinceAt(v, 'target') : null };
  return (
    <div className="ends read">
      <div className={`end${s ? '' : ' none'}`}>
        <span>{s && sets && sets.stop !== 'keep' ? notSet('stop', false, side) : side ? stopCap(side) : 'Stop'}</span>
        <strong className={s ? tone(stop.makes) : 'warn'}>{s ? makes(stop.makes) : 'None'}</strong>
        <small>
          {s ? (
            <Sentences
              of={[
                [`${far ? 'from now' : 'estimated'}, at ${priced(m, s)}${stop.whole ? ' for this order' : ''}`],
                ...(past.stop ? [[STOP_SAYS.since, makes(past.stop)] as const] : []),
                ...(stop.other ? [[stop.other.label(priced(m, stop.other.price)), makes(stop.other.makes)] as const] : []),
                ...(stop.reach ? [[STOP_SAYS.reach(stop.reach, priced(m, stop.reach.price), side), makes(stop.reach.makes)] as const] : []),
                ...(stop.whole ? [['The whole trade', makes(stop.whole)] as const] : []),
              ]}
            />
          ) : (
            'all of it can go'
          )}
        </small>
      </div>
      {target.held ? null : (
        <div className={`end${t ? '' : ' none'}`}>
          <span>{t && sets && sets.target !== 'keep' ? notSet('target') : 'Take profit'}</span>
          <strong className={t ? tone(target.makes) : ''}>
            {t ? (v.targets && target.makes === null ? partsMake(v.targets) : makes(target.makes)) : 'None'}
          </strong>
          <small>
            {t ? (
              <Sentences
                of={[
                  ...(v.targets?.map((one, i): readonly [says: string, amount?: string] => {
                    const says = `${near && i === 0 ? 'from now, ' : ''}${many(one.size, 8)} at ${priced(m, one.at)}`;
                    return one.makes === null ? [says] : [says, makes(one.makes)];
                  }) ?? [[`${near ? 'from now, ' : ''}at ${priced(m, t)}`] as const]),
                  ...(target.limit ? [[STOP_SAYS.limit(priced(m, target.limit.price)), makes(target.limit.makes)] as const] : []),
                  ...(past.target ? [[STOP_SAYS.since, makes(past.target)] as const] : []),
                ]}
              />
            ) : (
              'you close it yourself'
            )}
          </small>
        </div>
      )}
      {old && (s || t) ? (
        <p>
          {far || near
            ? AHEAD_FOOT
            : v.effect === 'shrinks'
              ? 'For what is left of the trade, from your entry. What you take out now comes on top.'
              : 'Estimated from your entry, not from now.'}
        </p>
      ) : null}
    </div>
  );
}
/** What is held, always at the foot of its panel: it stands there from the first picture on, and the words and figures come in above it. */
const Foot = ({ back, went, children }: { back?: (() => void) | undefined; went: boolean; children: ReactNode }): JSX.Element => (
  <div className="r-foot">
    {children}
    {back ? (
      // Its room stays when it goes, or the plate above it would drop under the hand that still holds it.
      <button type="button" className="r-back" style={went ? { visibility: 'hidden' } : undefined} onClick={back}>
        Change it
      </button>
    ) : null}
  </div>
);

/** A sentence leads straight here, without a form that would draw it: then the review lays its stop and target over the chart itself. */
function Laid({ draft, v, id, market, side }: { draft: Draft; v: Preview; id: string; market: string; side?: ExitSide | undefined }): null {
  const all = useMarks(useAsset(id)),
    /** The loss the review beside it leads with. */ ends = [reviewStop(draft, v), targetOf(v)] as const,
    [s, t] = [ends[0].at, ends[1].at],
    both = draft.do === 'open',
    /** A trade that isn't open yet has nothing at the exchange that its lines could be taken for. */ yet = (what: 'stop' | 'target') =>
      both ? null : { moves: others(all).some((l) => l.kind === what) },
    stop = s && (both || (draft.do === 'protect' && draft.stop !== 'keep')) ? s : null,
    fromHere = aheadAt(v, 'target') !== null || !!v.targets?.some((one) => one.ahead),
    target = t && (both || (draft.do === 'protect' && draft.target !== 'keep')) ? t : null;
  useShown({
    market,
    lines: [
      ...others(all).filter((l) => !(stop && l.kind === 'stop') && !(target && l.kind === 'target')),
      ...(stop
        ? [
            {
              id: 'new:stop',
              price: stop,
              word: onLine('stop', yet('stop'), ends[0].makes && makes(ends[0].makes), !!aheadAt(v, 'stop'), side),
              kind: 'stop' as const,
              bright: true,
            },
          ]
        : []),
      ...(target ? (v.targets ?? [{ at: target, makes: ends[1].makes }]) : []).map((one, i) => ({
        id: i ? `new:target:${i + 1}` : 'new:target',
        price: one.at,
        word: onLine('target', yet('target'), one.makes && makes(one.makes), fromHere),
        kind: 'target' as const,
        bright: true,
      })),
    ],
    bands: [...(stop ? [{ to: stop, good: false }] : []), ...(target ? [{ to: target, good: true }] : [])],
  });
  return null;
}
/** The chart beside a receipt keeps the market it was done in: a coin has another price than a long on it. */
function Beside({ id, market }: { id: string; market: string }): null {
  const all = useMarks(useAsset(id));
  useShown({ market, lines: others(all) });
  return null;
}
interface OrderAsk {
  draft: Draft;
  back?: () => void;
  said?: string | undefined;
}
export const Review = (p: OrderAsk): JSX.Element => (
  <Anew>
    <Order {...p} />
  </Anew>
);
function Order({ draft: asked, back, said }: OrderAsk): JSX.Element {
  /** See `Hold`. */
  const unsent = useRef(false);
  const plug = usePlug(),
    /** Made smaller here, so that it endangers nothing else. What was typed no longer says this order. */ [cut, cutTo] =
      useState<Draft | null>(null),
    draft = cut ?? asked,
    after = useAfter(),
    [state, turn] = useState<Going>('read'),
    sent = useRef<string | null>(null);
  const had = useRef(false),
    first = useStep('wallet');
  useGoing(state === 'checking' || state === 'sending');
  const market = 'market' in draft && draft.market ? draft.market : null,
    about = useDraftMarket(draft),
    m = useMarket(about),
    b = about ? baseOf(plug, about) : '',
    shifts = useShifts(plug, draft),
    {
      r,
      old,
      no,
      waits,
      awake,
      retired,
      step = retired ? undefined : first,
    } = useReview<Draft, Reviewed>(draft, (d) => openReview(plug, d), state !== 'read', 0, notYet(draft, shifts(null)) ?? undefined);
  if (state === 'read') had.current = !!market && !!known(plug.positions.read())?.some((p) => p.market === market);
  const guards = m?.kind === 'spot' && draft.do === 'protect',
    danger = useDanger(plug, draft, m, state !== 'read');
  const size = useResized(r, b),
    check = useChecklist(plug, draft, r?.preview ?? null, m?.kind === 'spot');
  useWatchBook(market);
  const go = (): void => {
    if (!r || !awake || check?.waits || state !== 'read' || sent.current === r.id) return;
    sent.current = r.id;
    turn('checking');
    const scope = scopeOf(plug);
    sendReviewed(
      plug,
      r,
      market,
      cut ? undefined : said,
      draft.do === 'cancel' ? 'Cancel the order' : title,
      () => turn('sending'),
      (out, words, d, times) => {
        turn('sent');
        after({ k: 'done', draft: d, out, words, ...times, scope }, market ? coinOf(plug, market) : null);
      },
    );
  };
  const v = useFigures(draft, { r, no, step, retired }),
    easy = useFirstReview(plug, draft, m, v),
    /** What they have to allow once: no fault of this order. */ allow = easy && step ? no : null,
    sums = shownOpenSums(v),
    was = shownShort(v?.before ?? NO_SHORT),
    ends = endsAt(v, (x) => priced(m, x)),
    own = v ? marginRows(m, v) : null,
    cuts = useCuts(draft, v, m?.kind === 'spot'),
    entry = entryReview(draft, m, b, cuts),
    title = cuts ?? draftTitle(whatGoes(draft, v), b, m?.kind === 'spot', (one) => baseOf(plug, one), shifts(r), v),
    red = draft.do === 'cancel' || draft.do === 'close all' || (draft.do === 'protect' && draft.stop === 'none'),
    sized = draft.do !== 'protect' && draft.do !== 'cancel',
    openPos = useKnown(plug.positions)?.find((p) => p.market === market),
    stopSide = draftExitSide(draft, openPos?.side, m?.kind === 'spot'),
    buys = m?.kind === 'spot' && draft.do === 'open' && draft.side === 'long';
  const set = draft.do === 'protect' ? (draft.stop !== 'keep' ? v?.exits?.stop : v?.exits?.target) : null,
    figure = v?.earns ? (
      <span className={tone(v.earns.amount)}>{makes(v.earns.amount)}</span>
    ) : draft.do === 'protect' ? (
      set ? (
        priced(m, set)
      ) : null
    ) : sized && v?.value ? (
      buys ? (
        costs(v.value)
      ) : (
        cash(v.value)
      )
    ) : null;
  const coin = market ? coinOf(plug, market) : null,
    /** Whoever isn't signed in reads one sentence here and no figures: the sheet needs no room for them. */ asksIn = !!useDoor() && !v;
  const figures = (
    <>
      {v && draft.do !== 'cancel' ? (
        <Ends
          draft={draft}
          v={v}
          m={m}
          spot={m?.kind === 'spot'}
          side={stopSide}
          old={draft.do !== 'open' || had.current}
          sets={draft.do === 'protect' ? draft : undefined}
        />
      ) : null}
      {v ? (
        <div className="tells">
          {v.size && sized ? (
            <Tell name="Size">
              {many(v.size, 8)} {b}
            </Tell>
          ) : null}
          {v.value && sized && v.earns ? <Tell name="Worth">{cash(v.value)}</Tell> : null}
          {v.price && draft.do !== 'protect' && draft.do !== 'change order' ? (
            <Tell name={priceIs(draft, v)}>{priced(m, v.price)}</Tell>
          ) : null}
          {v.worst && draft.do !== 'protect' ? (
            <Tell name="Worst price">{[priced(m, v.worst), slipSaid(v)].filter(Boolean).join(' · ')}</Tell>
          ) : null}
          {v.fee ? <Tell name="Fee">{costs(v.fee)}</Tell> : null}
          {guards && v.size && v.exits?.stop ? (
            <Tell name="It sells">
              {many(v.size, 8)} {b}
            </Tell>
          ) : null}
          {v.arrives ? <Tell name={guards ? 'You get about' : 'You get'}>{arrives(v.arrives)}</Tell> : null}
          {guards && atStop(v) ? (
            <Tell name="Against what it cost">
              <span className={tone(atStop(v))}>{makes(atStop(v))}</span>
            </Tell>
          ) : null}
          {own ? (
            <>
              <div className="tell head">
                <span>Your money</span>
                <small>now</small>
                <b>after</b>
              </div>
              {own.map(([name, was, then]) => (
                <Tell key={name} name={name} was={was}>
                  {then}
                </Tell>
              ))}
            </>
          ) : (
            <>
              {ends ? <Tell name="Liquidation">{ends}</Tell> : null}
              <div className="tell head">
                <span>Your trading account</span>
                <small>now</small>
                <b>{'when' in draft && draft.when ? 'once it fills' : 'after'}</b>
              </div>
              {(
                [
                  [worthName(v, 'Equity'), was.equity, sums.equityAfter],
                  ['Available', was.free, sums.freeAfter],
                  ['Reserved', was.marginUsed, sums.marginUsedAfter],
                ] as const
              ).map(([w, a, z]) =>
                // What the account is worth with one more coin in it isn't worked out, so that line says nothing here.
                m?.kind === 'spot' && z === null ? null : (
                  <Tell key={w} name={w} was={cash(a)}>
                    <i
                      className={
                        a === z || (a !== null && z !== null && cmp(a, z) === 0) ? 'same' : a !== null && z === null ? 'later' : ''
                      }
                    >
                      {afterwards(a, z)}
                    </i>
                  </Tell>
                ),
              )}
              {missingSays(v, cash) ? <Say warn>{missingSays(v, cash)}</Say> : null}
            </>
          )}
        </div>
      ) : null}
    </>
  );
  return (
    <div className={`form review${asksIn ? ' brief' : draft.do === 'cancel' ? ' cancels' : ''}`} key="review">
      {!back && v && coin?.k === 'coin' ? <Laid draft={draft} v={v} id={coin.id} market={market!} side={stopSide} /> : null}
      <Lead
        face={b ? <Face of={b} share={m?.group === 'stock'} /> : <Sign of="check" />}
        title={easy?.title ?? entry?.title ?? title}
        condition={entry?.lead}
        figure={figure}
        no={allow ? null : no}
        words={easy ? easy.line : r && !old ? plain(reviewLine(r)) : waits}
        changed={r?.changed}
      >
        {size ? <Say>{size}</Say> : null}
        {takesAway(v) ? <Say warn>{takesAway(v)}</Say> : null}
        {r?.preview.problems.map((p) => (
          <Say key={p.words} warn>
            {plain(p.words)}
          </Say>
        ))}
        <Goes as="m-check" asked={asked} draft={draft} v={v ?? undefined} still={state !== 'read'} to={cutTo} />
        {danger ? (
          <DangerWords
            of={danger}
            names={{ line: 'say-so impact', mark: 'impact-mark', cut: 'impact-cut' }}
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
          className="say-so"
        />
      </Lead>
      {easy && v ? (
        <>
          <Say>In a fast market the loss can be larger.</Say>
          <div className="tells">{v.fee ? <Tell name="Est. fee, ours and the exchange’s">{costs(v.fee)}</Tell> : null}</div>
          <AllFigures>
            <Affords plug={plug} draft={draft} v={v} still={state !== 'read'} beside={danger} only="quiet" className="say-so" />
            {figures}
          </AllFigures>
        </>
      ) : (
        figures
      )}
      {check && !(no && step) ? <Checklist of={check} still={state !== 'read'} /> : null}
      <Foot back={back} went={state !== 'read'}>
        {allow ? <p className="first-allow">{plain(allow)}</p> : null}
        {no && step ? (
          <Press autoFocus={!step.ends} press={() => {}} step={step}>
            {null}
          </Press>
        ) : (
          <Hold
            off={!r || !awake || !!check?.waits || state !== 'read'}
            why={state === 'read' ? (check?.waits ? `${TICK_FIRST}.` : NOT_READY) : undefined}
            unsent={state === 'read' && !check?.waits ? unsent : undefined}
            red={red}
            go={go}
          >
            {state === 'read' ? `Hold to ${low(easy?.title ?? title)}` : GOING[state]}
          </Hold>
        )}
      </Foot>
    </div>
  );
}

/** "Walk away": the review of what one press can do, as soon as the check knows it, or the verdict where nothing is left to do. */
export function LeaveIs(): JSX.Element {
  const now = useWalkNow(),
    after = useAfter();
  if (now.draft) return <Review draft={now.draft} />;
  const next = now.next,
    calm = now.is === 'go' || now.is === 'reading';
  return (
    <div className="form review brief">
      <Lead
        face={<Sign of={now.is === 'go' ? 'check' : now.is === 'reading' ? 'clock' : 'warn'} />}
        title={now.title}
        no={calm ? null : now.line}
        words={plain(now.line)}
      >
        {now.stays ? <Say>{plain(now.stays)}</Say> : null}
        <Tells go={now.is === 'go'} as="say-so" />
      </Lead>
      {next ? <Press press={() => after({ k: 'sure', draft: next.draft }, null)}>{next.name}</Press> : null}
    </div>
  );
}
/** What is true once it is done, read from the exchange after the answers came. */
function WalkedAway({ out }: { out: Extract<Outcome, { result: 'accepted' }> }): JSX.Element {
  const now = useWalkedAway(out),
    after = useAfter(),
    next = now.next;
  return (
    <div className="form receipt">
      <Slip title={now.title} part={!now.good} at={clock(Date.now())}>
        <div role="status">
          <Say warn={!now.good && now.is !== 'reading'}>{now.line}</Say>
        </div>
        {now.parts.map(({ words, done }) => (
          <Say key={words} warn={!done}>
            {words}
          </Say>
        ))}
        {now.stays ? <Say>{plain(now.stays)}</Say> : null}
        <Tells go={now.good} as="say-so" />
      </Slip>
      {next ? <Press press={() => after({ k: 'sure', draft: next.draft }, null)}>{next.name}</Press> : null}
    </div>
  );
}

/** Selling a coin out of the wallet. */
export const ReviewSale = (p: { ask: SaleAsk; back?: () => void }): JSX.Element => (
  <Anew>
    <Sale {...p} />
  </Anew>
);
function Sale({ ask, back }: { ask: SaleAsk; back?: () => void }): JSX.Element {
  /** See `Hold`. */
  const unsent = useRef(false);
  const plug = usePlug(),
    sale = plug.money!.sale!,
    after = useAfter(),
    a = useAsset(ask.asset),
    m = useMarket(a?.main),
    [state, turn] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    once = useRef<string | null>(null);
  useGoing(state === 'sending');
  const { r, old, no, awake, again, step } = useReview<SaleAsk, SaleReviewed>(
      ask,
      (d) => sale.review(d) as Promise<SaleReviewed | Refused>,
      state !== 'read',
      0,
    ),
    s = r?.sale;
  const go = (): void => {
    if (!r || !awake || state !== 'read' || once.current === r.id) return;
    once.current = r.id;
    turn('sending');
    fail(null);
    sale.send(r).then(
      (o) => {
        if (o.result === 'refused') {
          fail(o.words);
          turn('read');
          again();
          return;
        }
        turn('sent');
        did(plug, { words: `Sell ${ask.asset}`, undo: null });
        after(soldPage(o), a ? { k: 'coin', id: a.id } : null);
      },
      () => {
        turn('sent');
        fail('No response yet. It may be sold, so it isn’t sent again. Check Activity.');
      },
    );
  };
  return (
    <div className="form review">
      <Lead
        face={<Face of={ask.asset} />}
        title={`Sell ${a?.name ?? ask.asset}`}
        figure={s?.gets ? gets(s.gets) : null}
        no={bad ?? no}
        words={r && !old ? plain(r.words) : 'Reading the price…'}
        changed={r?.changed}
      />
      {s?.amount ? (
        <div className="tells">
          <Tell name="Leaves your wallet">
            {many(s.amount, 8)} {ask.asset}
          </Tell>
          <Tell name="Est. fill">{priced(m, s.price)}</Tell>
          <Tell name="Worth">{cash(s.value)}</Tell>
          <Tell name="Fee">{costs(s.fee)}</Tell>
          <div className="tell head">
            <span>Your wallet</span>
            <small>now</small>
            <b>after</b>
          </div>
          <Tell name="Dollars" was={cash(s.dollars?.before)}>
            {cash(s.dollars?.after)}
          </Tell>
          <Tell name={a?.name ?? ask.asset} was={many(s.have, 8)}>
            {Number(s.left) ? many(s.left!, 8) : 'none'}
          </Tell>
          <Say>If the price falls by more than 0.5% before you hold, nothing is sold.</Say>
        </div>
      ) : null}
      <Foot back={back} went={state !== 'read'}>
        {no && step ? (
          <Press autoFocus={!step.ends} press={() => {}} step={step}>
            {null}
          </Press>
        ) : (
          <Hold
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
      </Foot>
    </div>
  );
}

// ---------------------------------------------------------------- what came of it
const Tick = (): JSX.Element => (
  <svg className="tick" viewBox="0 0 40 40" aria-hidden>
    <circle cx="20" cy="20" r="18.500" />
    <path d="M12.500 20.800l5 5 10.500-11.500" />
  </svg>
);
export function Slip({
  title,
  at,
  figure,
  children,
  foot,
  part,
}: {
  title: string;
  /** Not all of it is done, so there is no tick. */
  part?: boolean;
  at: string;
  figure?: ReactNode;
  children?: ReactNode;
  foot?: ReactNode;
}): JSX.Element {
  return (
    <div className="slip">
      {part ? (
        <i className="mark">
          <Sign of="warn" />
        </i>
      ) : (
        <Tick />
      )}
      <h2>{title}</h2>
      {figure ? <strong>{figure}</strong> : null}
      <small>{at}</small>
      {children ? (
        <>
          <hr />
          {children}
        </>
      ) : null}
      {foot ? (
        <>
          <hr />
          {foot}
        </>
      ) : null}
    </div>
  );
}
/** What else waits for the person, so that one repair leads to the next. */
function Others({ but, ended }: { but: string | null; ended: string | null }): JSX.Element | null {
  const plug = usePlug();
  useKnown(plug.dangers);
  useKnown(plug.money?.moves);
  const all = otherNeeds(plug, but, ended);
  return all.length ? (
    <Group name="Also needs you" className="warm">
      {all.map((n) => (
        <Line
          key={n.id}
          to={n.page}
          face={n.market ? <Face of={baseOf(plug, n.market)} share={n.market.includes(':')} /> : <Sign of="between" />}
          name={n.words}
          more={n.when}
          b={n.cost ? costs(n.cost) : ''}
        />
      ))}
    </Group>
  ) : null;
}

/** Nothing went out, so the same order can be read again without going out twice. Where something has to be allowed first, that step stands here before it. */
function AfterStep({ draft }: { draft: Draft }): JSX.Element {
  const step = useStep('wallet'),
    after = useAfter(),
    plug = usePlug(),
    market = 'market' in draft && draft.market ? draft.market : null;
  return (
    <Press press={() => after({ k: 'sure', draft }, market ? coinOf(plug, market) : null)} step={step}>
      Review it again
    </Press>
  );
}
const NotOut = ({ children }: { children: ReactNode }): JSX.Element => (
  <div className="slip bad">
    <i className="mark">
      <Sign of="warn" />
    </i>
    <h2>It didn’t go out</h2>
    <small>Nothing changed</small>
    <hr />
    {children}
  </div>
);
/** A file of the app didn't come, so the order stayed here. */
function LoadsAgain({ draft }: { draft: Draft }): JSX.Element {
  const { words, label, press } = useGoingOn(usePlug(), draft);
  return (
    <>
      <NotOut>
        <Say warn>{words}</Say>
      </NotOut>
      <Press press={press}>{label}</Press>
    </>
  );
}
/** After "close everything": the way to what is still open, by a new review of only that. */
function CloseRest({ rest }: { rest: ReturnType<typeof useLeftOpen> }): JSX.Element | null {
  const after = useAfter(),
    plug = usePlug();
  return rest ? <Press press={() => after({ k: 'sure', draft: rest }, null)}>{closesWhat(rest, (x) => baseOf(plug, x))}</Press> : null;
}
/** What the engine said later about an answer that was lost, in its own words. */
const Later = ({ told }: { told: ReturnType<typeof useLost>['told'] }): JSX.Element => (
  <>
    {told.map((x) => (
      <Say key={`${x.market}:${x.at}:${x.review ?? ''}`} warn={!x.reached}>
        {plain(x.words)}
      </Say>
    ))}
  </>
);
/** The answer was lost: this page stays until the engine knows, and then says it. It never says by itself that something went through. */
export function Lost({
  market,
  words: pending,
  since,
  only,
  review,
  presses,
  atOnce,
}: {
  market: string | null;
  words: string;
  since: number;
  only?: boolean;
  review?: string;
  presses?: readonly string[];
  atOnce?: string | undefined;
}): JSX.Element {
  const { all, told, name, sub, words } = useLost(market, since, only, review ? [review] : presses, pending, atOnce);
  return (
    <div className={`slip${all ? '' : ' bad'}`} role="status">
      <i className={`mark${all ? ' plain' : ''}`}>
        <Sign of={all ? 'clock' : 'warn'} />
      </i>
      <h2>{name}</h2>
      <small>{sub}</small>
      <hr />
      {words ? <Say warn>{plain(words)}</Say> : null}
      <Later told={told} />
    </div>
  );
}
/** The same page from Home, and after a reload. */
export function LostIs(p: { market: string; words: string; since: number; only?: boolean; review?: string }): JSX.Element {
  const plug = usePlug(),
    b = baseOf(plug, p.market);
  return (
    <div className="form receipt">
      <Lost {...p} />
      {plug.deal && trades(p.market) ? (
        <Line to={{ k: 'deal', market: p.market, id: null }} face={<Sign of="chart" />} name="View trade history" />
      ) : null}
      <Line to={coinOf(plug, p.market)} face={<Face of={b} />} name={`Open market · ${b}`} />
    </div>
  );
}
type ReceiptAsk = Omit<Extract<Page, { k: 'done' }>, 'k'>;
export function Receipt(p: ReceiptAsk): JSX.Element {
  const elsewhere = useElsewhere(usePlug(), p);
  if (elsewhere)
    return (
      <div className="form receipt">
        <Say warn>{elsewhere}</Say>
      </div>
    );
  return p.draft.do === 'leave' && p.out.result === 'accepted' ? <WalkedAway out={p.out} /> : <ReceiptOf {...p} />;
}
function ReceiptOf({ draft, out, words, since, heard }: ReceiptAsk): JSX.Element {
  const plug = usePlug(),
    /** When it was sent, also where this page is opened again. */ [at] = useState(() => clock(since)),
    market = 'market' in draft && draft.market ? draft.market : null,
    about = useDraftMarket(draft),
    m = useMarket(about),
    b = about ? baseOf(plug, about) : '',
    p = useSomeRead(plug.positions).find((x) => x.market === market),
    held = useHeld(market ?? ''),
    coin = market ? coinOf(plug, market) : null,
    made = useMade(draft, out),
    r = made.record,
    { told, left, clear, title: ofAll } = useParts(draft, out),
    rest = useLeftOpen(draft, out),
    deal = dealAfter(draft, out),
    turned = useTurned(draft, since),
    [sent] = useState(() => since ?? Date.now()),
    now = useStands(draft, out, sent, made, heard),
    after = useAfter(),
    waiting = useWaiting(draft, out).left,
    again = useAgainAfter(market, r?.did === 'closed' ? r.at : null);
  if (out.result !== 'accepted')
    return (
      <div className="form receipt">
        {out.result === 'unanswered' ? (
          <Lost market={market} words={out.words} since={since ?? Infinity} presses={out.presses ?? []} atOnce={out.atOnce} />
        ) : isNotLoaded(out.code) ? (
          <LoadsAgain draft={draft} />
        ) : (
          <NotOut>
            <Say warn>{plain(out.words)}</Say>
          </NotOut>
        )}
        {plug.deal && deal ? <Line to={deal} face={<Sign of="chart" />} name="View trade history" /> : null}
        {out.result === 'refused' && !isNotLoaded(out.code) ? <AfterStep draft={draft} /> : null}
        <CloseRest rest={rest} />
        {coin ? <Line to={coin} face={<Face of={b} />} name={`Open market · ${m?.name ?? b}`} /> : null}
      </div>
    );
  /** One that waited may have filled since, so the exchange's record goes before the answer. */
  const got = r ?? { size: out.filled, price: out.price },
    filled = cmp(got.size, '0') > 0,
    buys = draft.do === 'open',
    trade = m?.kind === 'perp',
    worth = worthOf(got.size, got.price),
    /** A coin bought to own: how much of it stands first, also before the record is there. */ owns =
      m?.kind === 'spot' && buys && filled && draft.side === 'long',
    /** What it did to the trade in that market. Null: not known yet. */ became = trade && filled ? becameOf(draft, out, r, p) : null,
    /** It closed something, so its figure is what that made. What it was worth stands under it. */ closes =
      trade && filled && !ofAll && (r?.did ? closed(r) : draft.do === 'close' || became === 'smaller' || became === 'closed');
  /** What went through stands in the lines of the order itself, in what the engine said of it, and in what is protected now. */
  const parts = market && (filled || r) ? left.filter((x) => x.state !== 'done' || x.result) : left;
  const moved = marginDone(draft, m, p, out),
    title = now.title ?? ofAll ?? moved?.title ?? doneTitle(draft, b, trade, filled, became, clear, r, 'Bought'),
    /** The price that stands now. What was taken away may still be there for a moment, until the exchange is read again. */ set =
      draft.do !== 'protect'
        ? null
        : draft.stop !== 'keep'
          ? draft.stop === 'none'
            ? null
            : held?.stop
          : draft.target === 'none'
            ? null
            : held?.target;
  return (
    <div className="form receipt">
      {coin?.k === 'coin' ? <Beside id={coin.id} market={market!} /> : null}
      <Slip
        title={title}
        part={!clear || now.warn}
        at={r ? underOf(made, made.at ? clock(made.at) : at) : at}
        figure={
          out.earned ? (
            <span className={tone(out.earned)}>{cash(out.earned, true)}</span>
          ) : r && !ofAll ? (
            figureOf(made)
          ) : closes ? null : owns ? (
            `${many(got.size, 8)} ${b}`
          ) : worth ? (
            cash(worth)
          ) : set && !now.title ? (
            priced(m, set.trigger)
          ) : null
        }
        foot={
          p && trade && !now.reads && became !== 'closed' && (filled || !buys) ? (
            <GuardedNow market={p.market} as={Tell} />
          ) : trade && filled && became === 'open' && stopSent(draft) ? (
            <GuardSoon as={Tell} />
          ) : null
        }
      >
        {/* What the engine said at the press is only true as long as the order still waits, and what has happened since goes before it. */}
        <div role="status">
          {now.words ? (
            <Say warn={now.warn}>{now.words}</Say>
          ) : filled || (r?.state && r.state !== 'waits') ? null : (
            <Say>{moved?.words ?? plain(words)}</Say>
          )}
        </div>
        {moved?.now.map(([name, figure]) => (
          <Tell key={name} name={name}>
            {figure}
          </Tell>
        ))}
        {market && (filled || r) ? <OrderRows market={market} made={made} got={got} closes={closes} as={Tell} /> : null}
        {turned && (clear || became === 'open') ? (
          <Tell name={`Your ${turned.side} made, after fees`}>
            <span className={tone(turned.result)}>{cash(turned.result, true)}</span>
          </Tell>
        ) : null}
        <Later told={told} />
        {parts.map((x) =>
          // A sentence says itself what didn't happen and why: all of it, never cut off at the end of a line.
          x.state === 'refused' && /[.!]$/.test(x.words) ? (
            <Say key={`${x.market}:${x.words}`} warn>
              {plain(x.words)}
            </Say>
          ) : (
            <Tell key={`${x.market}:${x.words}`} name={plain(x.words)}>
              {x.result ? (
                <span className={tone(x.result)}>{cash(x.result, true)}</span>
              ) : x.state === 'done' ? (
                'done'
              ) : (
                <span className="warn">{x.state === 'refused' ? 'not done' : 'no answer yet'}</span>
              )}
            </Tell>
          ),
        )}
      </Slip>
      <CloseRest rest={rest} />
      {waiting ? (
        <>
          <Say warn>{waiting.words}</Say>
          <Press press={() => after({ k: 'sure', draft: waiting.cancel }, null)}>{waiting.name}</Press>
        </>
      ) : null}
      <EndNote market={market} closedAt={r?.did === 'closed' ? r.at : null} />
      <div className="from-here">
        {again ? <Line press={again} face={<Sign of="clock" />} name={AGAIN} /> : null}
        {plug.deal && deal ? <Line to={deal} face={<Sign of="chart" />} name="View trade history" /> : null}
        {coin ? <Line to={coin} face={<Face of={b} share={m?.group === 'stock'} />} name={`Open market · ${m?.name ?? b}`} /> : null}
        {coin && buys ? (
          <Line to={{ k: 'alert', id: (coin as { id: string }).id, market: market! }} face={<Sign of="bell" />} name="Set price alert" />
        ) : null}
        <Line to={{ k: 'next' }} face={<Sign of="clock" />} name="Upcoming" />
      </div>
      <Others but={draft.do === 'protect' ? market : null} ended={became === 'closed' ? market : null} />
    </div>
  );
}
/** One order of before, from the exchange's record: a line of what happened, and the page of an order that rests no longer. */
export function OrderSlip({ made, title }: { made: Made; title?: string | undefined }): JSX.Element {
  const plug = usePlug(),
    r = made.record!,
    m = useMarket(r.market),
    b = baseOf(plug, r.market),
    figure = figureOf(made);
  return (
    <div className="slip">
      <i className="mark plain">
        <Face of={b} share={m?.group === 'stock'} />
      </i>
      <h2>{title ?? idleTitle(r) ?? `${b} ${r.side === 'buy' ? 'bought' : 'sold'}`}</h2>
      {figure ? <strong>{figure}</strong> : null}
      <small>{underOf(made, `${day(r.at)}, ${clock(r.at)}`)}</small>
      <hr />
      <OrderRows market={r.market} made={made} as={Tell} />
      <GuardedNow market={r.market} since={r.at} over={<hr />} as={Tell} />
    </div>
  );
}
export function SoldSlip(x: {
  asset: string;
  amount: Dec;
  price: Dec;
  gets: Dec;
  fee: Dec;
  left: Dec;
  dollars: Dec;
  at: number;
}): JSX.Element {
  const a = useAsset(x.asset),
    m = useMarket(a?.main);
  return (
    <div className="form receipt">
      <Slip
        title={`${a?.name ?? x.asset} sold`}
        at={clock(x.at)}
        figure={cash(x.gets)}
        foot={
          <>
            <Tell name="Dollars in your wallet">{cash(x.dollars)}</Tell>
            <Tell name="You keep">{Number(x.left) ? `${many(x.left)} ${x.asset}` : 'nothing of it'}</Tell>
          </>
        }
      >
        <Tell name="You sold">
          {many(x.amount, 8)} {x.asset}
        </Tell>
        <Tell name="At">{priced(m, x.price)}</Tell>
        <Tell name="Fee inside it">{exact(x.fee)}</Tell>
      </Slip>
      <div className="from-here">
        <Line to={{ k: 'place', where: 'wallet' }} face={<Sign of="wallet" />} name="Look at your wallet" />
        {a ? <Line to={{ k: 'coin', id: a.id }} face={<Face of={x.asset} />} name={`Open market · ${a.name ?? x.asset}`} /> : null}
        <Line to={{ k: 'activity' }} face={<Sign of="clock" />} name="See it under Activity" />
      </div>
    </div>
  );
}
