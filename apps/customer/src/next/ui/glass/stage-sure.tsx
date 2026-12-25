/** The review, in the place of the form, and the receipt. What stands here is fixed by the engine; it is held until it fills, and it goes out once. */
import { timeWords } from '../columns/locale.ts';
import { Fragment, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { missingSays } from '../../base/aside.ts';
import { cmp } from '../../base/dec.ts';
import { shownOpenSums } from '../../base/dollars.ts';
import { did, undoAfter, undoOf } from '../../base/command/did.ts';
import { AHEAD_FOOT, STOP_SAYS, aheadAt, atStop, endsAt, exitsOf, notSet, onLine, sinceAt, stopOf, targetOf } from '../../base/exits.ts';
import type { Dec, Draft, MarketId, Outcome, Preview, Refused, Reviewed } from '../../plug.ts';
import type { SaleAsk, SaleReviewed } from '../../plug/money.ts';
import { costs, exact, gets, makes, afterwards } from '../columns/cents.ts';
import { becameOf, becameWords, closed, turnedWords, useMade, useTurned, worthOf, type Made } from '../columns/made.ts';
import { useStands } from '../columns/stands.ts';
import { GuardSoon, GuardedNow, OrderRows, figureOf, idleTitle, stopSent, underOf } from '../columns/record.tsx';
import { useLeftOpen } from '../columns/all-ends.tsx';
import { useMarks } from '../columns/coin.tsx';
import { marginDone, marginRows } from '../columns/margin.ts';
import { topUpDone, topUpRows, topUpTitle } from '../columns/top-up.ts';
import {
  Face,
  Sign,
  cash,
  day,
  many,
  plain,
  priced,
  tone,
  useAsset,
  useHeld,
  useKnown,
  useMarket,
  usePlug,
  useStep,
} from '../columns/kit.tsx';
import { dealAfter, tellPressed, trades } from '../columns/landed.ts';
import { leave } from '../columns/left.ts';
import {
  GOING,
  arrives,
  closesWhat,
  guarded,
  leaving,
  priceIs,
  useCuts,
  useLost,
  useParts,
  notYet,
  useReview,
  type Going,
} from '../columns/sure.tsx';
import { baseOf, coinOf, known, needs, type Page } from '../columns/trail.ts';
import { keepTyped } from '../columns/typed.ts';
import { others, useShown } from './stage-lines.ts';
import { Hold } from './hold.tsx';
import { Group, Line, Press, Say, Tell, useAfter, useGoing } from './stage-parts.tsx';

/** `spot`: it is bought or sold to own, never a long or a short. */
const TITLE = (d: Draft, b: string, spot: boolean, name: (market: MarketId) => string): string => {
  switch (d.do) {
    case 'open':
      return `${spot ? (d.side === 'long' ? 'Buy' : 'Sell') : d.side === 'long' ? 'Long' : 'Short'} ${b}`;
    case 'ladder':
      return `${d.side === 'long' ? 'Long' : 'Short'} ${b} with ${d.count} orders`;
    case 'close':
      return spot
        ? `Sell ${d.share === '1' ? 'all' : d.share === '0.5' ? 'half' : 'part'} of your ${b}`
        : d.share === '1'
          ? `Close ${b}`
          : d.share === '0.5'
            ? `Close half of ${b}`
            : `Close part of ${b}`;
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
const low = (t: string): string => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
const clock = (at = Date.now()): string => timeWords(at);

/** The head of a review: its one figure, and the sentence the engine wrote. */
function Lead({
  face,
  title,
  figure,
  no,
  words,
  changed,
  children,
}: {
  face: JSX.Element;
  title: string;
  figure?: ReactNode;
  no: string | null;
  words: string;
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
/** What it would do at its two ends, in the same two places as in the form. */
export function Ends({
  v,
  m,
  spot,
  old,
  sets,
}: {
  v: Preview;
  m: ReturnType<typeof useMarket>;
  spot?: boolean;
  /** The trade is open already: what its ends bring counts from where he got in, not from now. */ old?: boolean;
  /** What is being set here. The other end may stand at the exchange already, and this one doesn't. */ sets?:
    Pick<Extract<Draft, { do: 'protect' }>, 'stop' | 'target'> | undefined;
}): JSX.Element | null {
  if (!exitsOf(v) || spot) return null;
  const stop = stopOf(v),
    target = targetOf(v),
    s = stop.at,
    t = target.at,
    far = s ? aheadAt(v, 'stop') : null,
    near = t ? aheadAt(v, 'target') : null,
    past = { stop: s ? sinceAt(v, 'stop') : null, target: t ? sinceAt(v, 'target') : null };
  return (
    <div className="ends read">
      <div className={`end${s ? '' : ' none'}`}>
        <span>{s && sets && sets.stop !== 'keep' ? notSet('stop') : 'Stop'}</span>
        <strong className={s ? tone(stop.makes) : 'warn'}>{s ? makes(stop.makes) : 'None'}</strong>
        <small>
          {s ? (
            <Sentences
              of={[
                [`${far ? 'from now' : 'estimated'}, at ${priced(m, s)}${stop.whole ? ' for this order' : ''}`],
                ...(past.stop ? [[STOP_SAYS.since, makes(past.stop)] as const] : []),
                ...(stop.near ? [[STOP_SAYS.opened(priced(m, v.price)), makes(stop.near)] as const] : []),
                ...(stop.reach ? [[STOP_SAYS.reach(stop.reach, priced(m, stop.reach.price)), makes(stop.reach.makes)] as const] : []),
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
          <span>{t && sets && sets.target !== 'keep' ? notSet('target') : 'Target'}</span>
          <strong className={t ? tone(target.makes) : ''}>{t ? makes(target.makes) : 'None'}</strong>
          <small>
            {t ? (
              <Sentences
                of={[
                  [`${near ? 'from now, ' : ''}at ${priced(m, t)}`],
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
function Laid({ draft, v, id, market }: { draft: Draft; v: Preview; id: string; market: string }): null {
  const all = useMarks(useAsset(id)),
    ends = [stopOf(v), targetOf(v)] as const,
    [s, t] = [ends[0].at, ends[1].at],
    both = draft.do === 'open',
    /** A trade that isn't open yet has nothing at the exchange that its lines could be taken for. */ yet = (what: 'stop' | 'target') =>
      both ? null : { moves: others(all).some((l) => l.kind === what) },
    stop = s && (both || (draft.do === 'protect' && draft.stop !== 'keep')) ? s : null,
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
              word: onLine('stop', yet('stop'), ends[0].makes && makes(ends[0].makes), !!aheadAt(v, 'stop')),
              kind: 'stop' as const,
              bright: true,
            },
          ]
        : []),
      ...(target
        ? [
            {
              id: 'new:target',
              price: target,
              word: onLine('target', yet('target'), ends[1].makes && makes(ends[1].makes), !!aheadAt(v, 'target')),
              kind: 'target' as const,
              bright: true,
            },
          ]
        : []),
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
export function Review({ draft, back, said }: { draft: Draft; back?: () => void; said?: string | undefined }): JSX.Element {
  const plug = usePlug(),
    after = useAfter(),
    [state, turn] = useState<Going>('read'),
    sent = useRef<string | null>(null);
  const had = useRef(false),
    first = useStep('wallet');
  useGoing(state === 'checking' || state === 'sending');
  const market = 'market' in draft && draft.market ? draft.market : null,
    m = useMarket(market),
    b = market ? baseOf(plug, market) : '',
    {
      r,
      old,
      no,
      waits,
      awake,
      retired,
      step = retired ? undefined : first,
    } = useReview<Draft, Reviewed>(draft, (d) => plug.review(d), state !== 'read', 0, notYet(draft) ?? undefined);
  if (state === 'read') had.current = !!market && !!known(plug.positions.read())?.some((p) => p.market === market);
  const guards = m?.kind === 'spot' && draft.do === 'protect';
  // An order book that nobody watched has no price to promise.
  useEffect(() => {
    if (!market) return;
    const off = [plug.book(market).watch(() => {}), plug.quote(market).watch(() => {})];
    return () => off.forEach((f) => f());
  }, [plug, market]);
  const over = (out: Outcome, words: string, d: Draft, since: number): void => {
    turn('sent');
    tellPressed(null);
    after({ k: 'done', draft: d, out, words, since }, market ? coinOf(plug, market) : null);
  };
  const go = (): void => {
    if (!r || !awake || state !== 'read' || sent.current === r.id) return;
    sent.current = r.id;
    turn('checking');
    tellPressed(r.draft);
    const undo = undoOf(plug, r.draft),
      since = Date.now();
    plug
      .send(
        r,
        leaving(() => turn('sending')),
      )
      .then(
        (out) => {
          if (out.result === 'accepted') {
            keepTyped(plug, said, out);
            did(plug, { words: draft.do === 'cancel' ? 'Cancel the order' : title, ...undoAfter(plug, r.draft, out, undo) });
            if (market && r.draft.do === 'close') leave({ kind: 'weekend', market });
          }
          over(out, r.words, r.draft, since);
        },
        () =>
          over(
            { result: 'unanswered', words: 'No answer yet. It may have gone out, so it isn’t sent again. Look at your orders.' },
            r.words,
            r.draft,
            since,
          ),
      );
  };
  const v = r?.preview,
    sums = shownOpenSums(v),
    ends = endsAt(v, (x) => priced(m, x)),
    own = v ? marginRows(m, v) : null,
    tops = v ? topUpRows(draft, m, v) : null,
    cuts = useCuts(draft, v),
    title = cuts ?? TITLE(draft, b, m?.kind === 'spot', (one) => baseOf(plug, one)),
    red = draft.do === 'cancel' || draft.do === 'close all' || (draft.do === 'protect' && draft.stop === 'none'),
    sized = draft.do !== 'protect' && draft.do !== 'cancel',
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
  const coin = market ? coinOf(plug, market) : null;
  return (
    <div className={`form review${draft.do === 'cancel' ? ' brief' : ''}`} key="review">
      {!back && v && coin?.k === 'coin' ? <Laid draft={draft} v={v} id={coin.id} market={market!} /> : null}
      <Lead
        face={b ? <Face of={b} share={m?.group === 'stock'} /> : <Sign of="check" />}
        title={title}
        figure={figure}
        no={no}
        words={r && !old ? plain(r.words) : waits}
        changed={r?.changed}
      >
        {v?.removes?.length ? <Say warn>{`This takes your ${v.removes.join(' and your ')} away.`}</Say> : null}
        {v?.problems.map((p) => (
          <Say key={p.words} warn>
            {plain(p.words)}
          </Say>
        ))}
      </Lead>
      {v && draft.do !== 'cancel' ? (
        <Ends
          v={v}
          m={m}
          spot={m?.kind === 'spot'}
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
          {v.worst && draft.do !== 'protect' ? <Tell name="Never worse than">{priced(m, v.worst)}</Tell> : null}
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
          {tops ? (
            tops.map(([name, value]) => (
              <Tell key={name} name={name}>
                {value}
              </Tell>
            ))
          ) : own ? (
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
                <b>after</b>
              </div>
              {(
                [
                  ['All of it', v.before.equity, sums.equityAfter],
                  ['Free to use', v.before.free, sums.freeAfter],
                  ['Set aside', v.before.marginUsed, sums.marginUsedAfter],
                ] as const
              ).map(([w, a, z]) =>
                // What the account is worth with one more coin in it isn't worked out, so that line says nothing here.
                m?.kind === 'spot' && z === null ? null : (
                  <Tell key={w} name={w} was={cash(a)}>
                    <i className={a === z || (a !== null && z !== null && cmp(a, z) === 0) ? 'same' : ''}>{afterwards(a, z)}</i>
                  </Tell>
                ),
              )}
              {missingSays(v, cash) ? <Say warn>{missingSays(v, cash)}</Say> : null}
            </>
          )}
        </div>
      ) : null}
      <Foot back={back} went={state !== 'read'}>
        {no && step ? (
          <Press autoFocus press={() => {}} step={step}>
            {null}
          </Press>
        ) : (
          <Hold off={!r || !awake || state !== 'read'} red={red} go={go}>
            {state === 'read' ? `Hold to ${low(title)}` : GOING[state]}
          </Hold>
        )}
      </Foot>
    </div>
  );
}

/** Selling a coin out of the wallet. */
export function ReviewSale({ ask, back }: { ask: SaleAsk; back?: () => void }): JSX.Element {
  const plug = usePlug(),
    sale = plug.money!.sale!,
    after = useAfter(),
    a = useAsset(ask.asset),
    m = useMarket(a?.main),
    [state, turn] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    once = useRef<string | null>(null);
  useGoing(state === 'sending');
  const { r, old, no, awake, again } = useReview<SaleAsk, SaleReviewed>(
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
        after(
          {
            k: 'sold',
            asset: o.sale.asset,
            amount: o.sale.amount!,
            price: o.sale.price!,
            gets: o.sale.gets!,
            fee: o.sale.fee!,
            left: o.sale.left!,
            dollars: o.sale.dollars!.after,
            at: o.at,
          },
          a ? { k: 'coin', id: a.id } : null,
        );
      },
      () => {
        turn('sent');
        fail('No answer yet. It may be sold, so it isn’t sent again. Look under Activity.');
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
          <Tell name="Price you get">{priced(m, s.price)}</Tell>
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
        <Hold off={!r || !awake || state !== 'read'} go={go}>
          {state === 'sending' ? 'Selling…' : state === 'sent' ? 'Sold' : `Hold to sell ${s?.amount ? many(s.amount, 8) : ''} ${ask.asset}`}
        </Hold>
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
function Others({ but }: { but: string | null }): JSX.Element | null {
  const plug = usePlug();
  useKnown(plug.dangers);
  useKnown(plug.money?.moves);
  const all = needs(plug).filter((n) => n.market !== but || !but);
  return all.length ? (
    <Group name="Also needs you" className="warm">
      {all.map((n) => (
        <Line
          key={n.id}
          to={n.page}
          face={n.market ? <Face of={baseOf(plug, n.market)} share={n.market.includes(':')} /> : <Sign of="between" />}
          name={n.words}
          more={n.when}
          b={n.cost ? cash(n.cost) : ''}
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
      <Say key={`${x.market}:${x.at}`} warn={!x.reached}>
        {plain(x.words)}
      </Say>
    ))}
  </>
);
/** The answer was lost: this page stays until the engine knows, and then says it. It never says by itself that something went through. */
export function Lost({ market, words, since, only }: { market: string | null; words: string; since: number; only?: boolean }): JSX.Element {
  const { all, told, name, sub } = useLost(market, since, only);
  return (
    <div className={`slip${all ? '' : ' bad'}`} role="status">
      <i className={`mark${all ? ' plain' : ''}`}>
        <Sign of={all ? 'clock' : 'warn'} />
      </i>
      <h2>{name}</h2>
      <small>{sub}</small>
      <hr />
      {all || !words ? null : <Say warn>{plain(words)}</Say>}
      <Later told={told} />
    </div>
  );
}
/** The same page from Home, and after a reload. */
export function LostIs(p: { market: string; words: string; since: number; only?: boolean }): JSX.Element {
  const plug = usePlug(),
    b = baseOf(plug, p.market);
  return (
    <div className="form receipt">
      <Lost {...p} />
      {plug.deal && trades(p.market) ? (
        <Line to={{ k: 'deal', market: p.market, id: null }} face={<Sign of="chart" />} name="This trade, from its first order on" />
      ) : null}
      <Line to={coinOf(plug, p.market)} face={<Face of={b} />} name={`Look at ${b}`} />
    </div>
  );
}
export function Receipt({ draft, out, words, since }: { draft: Draft; out: Outcome; words: string; since?: number }): JSX.Element {
  const plug = usePlug(),
    /** When it was sent, also where this page is opened again. */ [at] = useState(() => clock(since)),
    market = 'market' in draft && draft.market ? draft.market : null,
    m = useMarket(market),
    b = market ? baseOf(plug, market) : '',
    p = (useKnown(plug.positions) ?? []).find((x) => x.market === market),
    held = useHeld(market ?? ''),
    coin = market ? coinOf(plug, market) : null,
    made = useMade(draft, out),
    r = made.record,
    { told, left, clear, title: ofAll } = useParts(draft, out, since),
    rest = useLeftOpen(draft, out, since),
    deal = dealAfter(draft, out),
    turned = useTurned(draft, since),
    [sent] = useState(() => since ?? Date.now()),
    now = useStands(draft, out, sent, made);
  if (out.result !== 'accepted')
    return (
      <div className="form receipt">
        {out.result === 'unanswered' ? (
          <Lost market={market} words={out.words} since={since ?? Infinity} />
        ) : (
          <div className="slip bad">
            <i className="mark">
              <Sign of="warn" />
            </i>
            <h2>It didn’t go out</h2>
            <small>Nothing changed</small>
            <hr />
            <Say warn>{plain(out.words)}</Say>
          </div>
        )}
        {plug.deal && deal ? <Line to={deal} face={<Sign of="chart" />} name="This trade, from its first order on" /> : null}
        {out.result === 'refused' ? <AfterStep draft={draft} /> : null}
        <CloseRest rest={rest} />
        {coin ? <Line to={coin} face={<Face of={b} />} name={`Look at ${m?.name ?? b}`} /> : null}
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
  const moved = marginDone(draft, m, p) ?? topUpDone(draft),
    title =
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
                    ? 'Bought'
                    : 'Sold'
                  : draft.do === 'close'
                    ? 'Sold'
                    : draft.do === 'flip'
                      ? turnedWords(became, b, clear, r)
                      : 'Done'
              : (idleTitle(r) ?? (buys || (draft.do === 'close' && draft.kind === 'limit') ? 'It waits for your price' : 'Done'))),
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
      <div className="from-here">
        {plug.deal && deal ? <Line to={deal} face={<Sign of="chart" />} name="This trade, from its first order on" /> : null}
        {coin ? <Line to={coin} face={<Face of={b} share={m?.group === 'stock'} />} name={`Look at ${m?.name ?? b}`} /> : null}
        {coin && buys ? (
          <Line to={{ k: 'alert', id: (coin as { id: string }).id, market: market! }} face={<Sign of="bell" />} name="Tell me at a price" />
        ) : null}
        <Line to={{ k: 'next' }} face={<Sign of="clock" />} name="What comes next" />
      </div>
      <Others but={draft.do === 'protect' ? market : null} />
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
        {a ? <Line to={{ k: 'coin', id: a.id }} face={<Face of={x.asset} />} name={`Look at ${a.name ?? x.asset}`} /> : null}
        <Line to={{ k: 'activity' }} face={<Sign of="clock" />} name="See it under Activity" />
      </div>
    </div>
  );
}
export const finished = (p: Page): boolean => p.k === 'done' || p.k === 'sold';
