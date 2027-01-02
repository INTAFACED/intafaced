/** What a sentence would do, in a few figures: the strip on the Mac and the panel on the phone say the same. */
import { someRead } from '../../base/known.ts';
import { Affords } from '../columns/afford.tsx';
import { isUnread } from '../columns/can-pay.ts';
import { useContext, type JSX, type ReactNode } from 'react';
import { inOurWords } from '../../base/command/our-words.ts';
import { add, cmp, neg, round, sign, sub } from '../../base/dec.ts';
import { goesItself } from '../../base/distance.ts';
import { AHEAD_FOOT, STOP_SAYS, reviewStop, stopOf, targetOf, aheadAt } from '../../base/exits.ts';
import { draftExitSide, metNoun } from '../../base/stop-words.ts';
import { kindOf } from '../../base/also.ts';
import { useAge } from '../../base/prices.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Draft, MarketId, Plug, Preview } from '../../plug.ts';
import type { Where } from '../../plug/money.ts';
import { gets, makes } from '../columns/cents.ts';
import { costs } from '../columns/cents-of.ts';
import { marketsBy, plain, useMarket, usePlug } from '../columns/kit.tsx';
import { useDraftMarket } from '../columns/pieces.tsx';
import { cash, many, priced, tone } from '../columns/figure.ts';
import { arrives } from '../columns/sure.tsx';
import { feeAhead } from '../columns/outcome.ts';
import { baseOf, known, type Page } from '../columns/trail.ts';
import { forced } from '../../base/if-moved.ts';
import { useCounted } from '../columns/state.tsx';
import { projectAll, readNow, type If } from '../sheet/rows.ts';
import { useOnLayout } from '../columns/kept.ts';
import { wouldOf } from './would.ts';
import { WouldIs } from './would-is.ts';

/** The words can stay the same while the price changes. Show the figures of this answer on Home until the answer leaves. */
function useProjection(plug: Plug, page: Page, inputs: readonly unknown[], preview?: Preview): void {
  const would = useContext(WouldIs);
  useOnLayout([would], () => () => would.say(null));
  useOnLayout([would, plug, JSON.stringify(page), ...inputs], () => would.say(wouldOf(plug, page, preview)));
}

const AT: Record<Where, string> = {
  wallet: 'in your wallet',
  trading: 'in trading',
  spending: 'to spend',
  savings: 'in savings',
  protected: 'in protected money',
  ideas: 'with your ideas and copies',
  orders: 'in your wallet for orders',
};
/**
 * What is left of it once so much has gone. Null: less lies there, so nothing can be said before the rest is. How much savings put in then, only their
 * service says: with what is missing comes what stays ready in the wallet.
 */
export const leftOf = (before: Dec, goes: Dec): Dec | null => (cmp(goes, before) > 0 ? null : sub(before, goes));
/**
 * What lies in one place before and after: only the thing that moves, so that nobody reads the coins beside it as dollars. Null while that place is
 * still being read, or where it couldn't be: a sum of what nobody read is no zero. `after` null: more is to leave the wallet than lies there.
 */
export function lies(plug: Plug, asset: string, where: Where, by: Dec): { name: string; before: Dec; after: Dec | null } | null {
  const read = known(plug.holdings.read());
  if (!read || isUnread(plug, where, asset)) return null;
  const all = read.filter((h) => h.asset === asset && h.where === where && !h.onItsWay);
  if (!all.length && by.startsWith('-')) return null;
  const before = all.reduce<Dec>((n, h) => add(n, h.amount, h.borrowed?.amount ?? '0'), '0'),
    left = by.startsWith('-') ? leftOf(before, neg(by)) : add(before, by);
  return { name: `${asset === 'USDC' ? 'Dollars' : asset} ${AT[where]}`, before, after: left ?? (where === 'wallet' ? null : '0') };
}

/** The label of a price, until that isn't of now: then it says of when it is, in the words of the room's top line (#20800). `id`: its market, or null for the whole list. */
export function Dated({ id, children }: { id: MarketId | null; children: string }): JSX.Element {
  const plug = usePlug();
  return <>{useAge(id ? plug.quote(id) : plug.quotes)?.say ?? children}</>;
}
/** `dated`: the figure is the price of this market, so its label goes by `Dated`. */
export const Pair = ({
  name,
  children,
  t,
  dated,
}: {
  name: string;
  children: ReactNode;
  t?: string;
  dated?: MarketId | null | undefined;
}): JSX.Element => (
  <div>
    <dt>{dated === undefined ? name : <Dated id={dated}>{name}</Dated>}</dt>
    <dd className={t}>{children}</dd>
  </div>
);
/** What a stop or a target makes. In the seconds before the exchange has said its fee, that is the move of the price alone, and it says so. */
export const Makes = ({ of, bare }: { of: Dec | null; bare: Dec | null | undefined }): JSX.Element => (
  <>{of === null && bare ? `${makes(bare)} before fees` : makes(of)}</>
);
/** The same as one row of figures, for the strip. */
export function DraftSum({ draft }: { draft: Draft }): JSX.Element {
  const plug = usePlug(),
    market = 'market' in draft && draft.market ? draft.market : null,
    about = useDraftMarket(draft),
    m = useMarket(about);
  const quote = useLive(plug.quote(about ?? '')),
    account = useLive(plug.account),
    positions = useLive(plug.positions),
    holdings = useLive(plug.holdings),
    v = plug.preview(draft),
    trouble = v.problems.find((p) => p.weight === 'stops') ?? v.problems[0],
    b = about ? baseOf(plug, about) : '',
    what = draft.do,
    /** It waits at a price of theirs. */ own = what === 'change order' || ('kind' in draft && draft.kind === 'limit'),
    waitsFor = draft.do === 'open' ? (draft.when ?? null) : null,
    stop = reviewStop(draft, v),
    target = targetOf(v),
    far = aheadAt(v, 'stop'),
    near = aheadAt(v, 'target'),
    openPos = someRead(positions).find((p) => p.market === market),
    leverage = draft.do === 'open' && m?.kind === 'perp' ? (draft.leverage ?? openPos?.leverage) : null,
    mode = draft.do === 'open' ? (draft.marginMode ?? openPos?.marginMode) : null,
    stopSide = draftExitSide(draft, openPos?.side, m?.kind === 'spot');
  useProjection(plug, { k: 'sure', draft }, [m, quote, account, positions, holdings], v);
  return (
    <>
      {trouble ? <p className="a-words warn">{plain(trouble.words)}</p> : null}
      {waitsFor && !trouble ? <p className="a-words">{goesItself(draft.do === 'open' && draft.side === 'long')}</p> : null}
      <dl className="a-sum">
        {v.size && what !== 'protect' ? (
          <Pair name="Size">
            {many(v.size, 5)} {b}
          </Pair>
        ) : null}
        {leverage ? (
          <Pair name="Leverage">
            {leverage}× {mode}
          </Pair>
        ) : null}
        {v.value && what !== 'protect' ? <Pair name="Worth">{cash(v.value)}</Pair> : null}
        {waitsFor ? <Pair name="Trigger price">{priced(m, waitsFor)}</Pair> : null}
        {waitsFor && own && 'price' in draft && draft.price ? <Pair name="Limit price">{priced(m, draft.price)}</Pair> : null}
        {v.price && what !== 'protect' && !waitsFor ? (
          <Pair
            /* Several limit orders: their average once all have filled, named as in the review. It is no price of now. */
            name={own ? 'Your price' : what === 'ladder' ? 'Est. fill' : 'Price now'}
            dated={own || what === 'ladder' ? undefined : about}
          >
            {priced(m, v.price)}
          </Pair>
        ) : null}
        {v.earns ? (
          <Pair name="It brings" t={tone(v.earns.amount)}>
            {makes(v.earns.amount)}
          </Pair>
        ) : null}
        {stop.at ? (
          <Pair
            name={far ? STOP_SAYS.ahead('stop', priced(m, stop.at), stopSide) : STOP_SAYS.at(priced(m, stop.at), stopSide)}
            t={tone(stop.makes ?? v.bare?.stop)}
          >
            <Makes of={stop.makes} bare={v.bare?.stop} />
          </Pair>
        ) : null}
        {stop.other ? (
          <Pair name={stop.other.label(priced(m, stop.other.price))} t={tone(stop.other.makes)}>
            {makes(stop.other.makes)}
          </Pair>
        ) : null}
        {stop.reach ? (
          <Pair name={STOP_SAYS.reach(stop.reach, priced(m, stop.reach.price), stopSide)} t={tone(stop.reach.makes)}>
            {makes(stop.reach.makes)}
          </Pair>
        ) : null}
        {stop.whole ? (
          <Pair name="Whole trade, stopped" t={tone(stop.whole)}>
            {makes(stop.whole)}
          </Pair>
        ) : null}
        {/* Each part by itself: what all of them bring is no figure of the nearest one. */}
        {v.targets?.map((one) => (
          <Pair
            key={one.at}
            name={`${many(one.size, 5)} ${b} at take profit ${priced(m, one.at)}${one.ahead ? ', from now' : ''}`}
            t={tone(one.makes)}
          >
            <Makes of={one.makes} bare={undefined} />
          </Pair>
        ))}
        {target.at && !v.targets ? (
          <Pair
            name={near ? STOP_SAYS.ahead('target', priced(m, target.at)) : `Take profit ${priced(m, target.at)}`}
            t={tone(target.makes ?? v.bare?.target)}
          >
            <Makes of={target.makes} bare={v.bare?.target} />
          </Pair>
        ) : null}
        {target.limit ? (
          <Pair name={STOP_SAYS.limit(priced(m, target.limit.price))} t={tone(target.limit.makes)}>
            {makes(target.limit.makes)}
          </Pair>
        ) : null}
        {v.fee ? <Pair name="Fee">{costs(v.fee)}</Pair> : null}
        {v.arrives ? <Pair name="You get">{arrives(v.arrives)}</Pair> : null}
      </dl>
      {/* What they can allow right here is no reason to keep from them whether they can afford it. */}
      {v.problems.some((p) => !p.next) ? null : <Affords plug={plug} draft={draft} v={v} className="a-words" />}
    </>
  );
}
/** From when the figures of `DraftSum` count. It listens as they do: the sentence stays while a figure can still turn from one into the other. */
export function EndsFoot({ draft }: { draft: Draft }): JSX.Element {
  const plug = usePlug();
  useLive(plug.quote('market' in draft && draft.market ? draft.market : ''));
  useLive(plug.account);
  useLive(plug.positions);
  const v = plug.preview(draft);
  if (aheadAt(v, 'stop') !== null || aheadAt(v, 'target') !== null) return <>{AHEAD_FOOT} Nothing is sent yet.</>;
  if (stopOf(v).makes === null && targetOf(v).makes === null) return <>Nothing is sent yet.</>;
  return <>Estimated from your entry. Nothing is sent yet.</>;
}
export function MoneySum({
  page,
  helps,
}: {
  page: Extract<Page, { k: 'suremoney' | 'suresell' }>;
  /** What brings the rest where the wallet has too little, for whoever doesn't say it beside this. */ helps?: string | null;
}): JSX.Element | null {
  const plug = usePlug();
  const holdings = useLive(plug.holdings);
  useProjection(plug, page, [holdings]);
  if (page.k === 'suresell') {
    const x = plug.money?.sale?.look(page.ask);
    return x ? (
      <>
        {x.problem ? <p className="a-words warn">{plain(x.problem)}</p> : null}
        <dl className="a-sum">
          <Pair name="You sell">
            {many(x.amount ?? '0', 5)} {x.asset}
          </Pair>
          <Pair name="Price now" dated={null}>
            {x.price ? many(x.price, 6) : '–'}
          </Pair>
          <Pair name="You get" t="up">
            {gets(x.gets)}
          </Pair>
          <Pair name="Fee">{costs(x.fee)}</Pair>
          <Pair name="You keep">
            {many(x.left ?? '0', 5)} {x.asset}
          </Pair>
        </dl>
      </>
    ) : null;
  }
  const v = plug.money?.preview(page.draft),
    d = page.draft,
    trouble = v?.problems.find((p) => p.weight === 'stops') ?? v?.problems[0],
    sum = (x: string | null | undefined): string => (!x ? '–' : d.asset === 'USDC' ? cash(x) : `${many(x, 5)} ${d.asset}`),
    rest = v?.amount ? lies(plug, d.asset, d.from, neg(v.amount)) : null;
  if (!v) return null;
  return (
    <>
      {trouble ? <p className="a-words warn">{plain(trouble.words)}</p> : null}
      {helps ? <p className="a-words">{helps}</p> : null}
      <dl className="a-sum">
        <Pair name="Leaves">{sum(v.amount)}</Pair>
        <Pair name="Fee">{feeAhead(v)}</Pair>
        <Pair name="Arrives" t="up">
          {sum(v.arrives)}
        </Pair>
        {v.takes ? <Pair name="Takes about">{v.takes < 90 ? `${v.takes} s` : `${Math.round(v.takes / 60)} min`}</Pair> : null}
        {rest?.after ? <Pair name={`${rest.name} then`}>{sum(rest.after)}</Pair> : null}
      </dl>
    </>
  );
}
/** What a move of every price would do, in the same figures as the big line. */
export function WhatSum({ move }: { move: number }): JSX.Element {
  const plug = usePlug(),
    owns = known((plug.seen ?? plug).holdings.read())?.filter((h) => !h.aside && h.asset !== 'USDC'),
    // A coin without a price now isn't in the sum. Before any of it is read there is no sum, and never a nought.
    bare = owns?.filter((h) => h.value === null) ?? [],
    counted = useCounted(),
    now = readNow(plug),
    x = counted === 'all' ? projectAll(plug, now, move) : null,
    unread = x?.change == null || !owns || (bare.length > 0 && bare.length === owns.length),
    wait = counted === 'unread' || x?.change === null ? 'Can’t be read now' : 'Reading…',
    // What ends or fills on the way is said with the sum it belongs to, and not alone.
    ends = [...(x?.ends ?? []), ...(x?.opened ?? [])],
    own = x?.own ?? [],
    of = (e: string): string =>
      ends
        .filter((q) => q.ends === e)
        .map((q) => baseOf(plug, q.market))
        .join(', '),
    stops = [of('stop'), ...ownAt(own, 'stop'), ...ideasAtStop(x?.stopped)].filter(Boolean).join(', '),
    targets = [of('target'), ...ownAt(own, 'target')].filter(Boolean).join(', '),
    gone = forced(of('liquidation') ? [of('liquidation')] : [], x?.unsure ?? false),
    fills = x ? onTheWay(plug, x) : '',
    unsaid = x ? notCounted(plug, x) : '',
    // The coin share is the difference between displayed dollars, including at negative half dollars.
    all = unread ? null : round(x.change, 0, 'half-up'),
    trades = x?.trades == null ? null : round(x.trades, 0, 'half-up'),
    byIdeas = x?.byIdeas == null ? '0' : round(x.byIdeas, 0, 'half-up'),
    coins = all === null || trades === null ? null : sub(sub(all, trades), byIdeas),
    sum = (v: Dec | null): string => (v === null ? wait : cash(v, true, 0));
  useLive(plug.account);
  const openPosList = someRead(useLive(plug.positions));
  useLive((plug.seen ?? plug).holdings);
  const stopSides = [
    ...ends.filter((q) => q.ends === 'stop').map((q) => openPosList.find((p) => p.market === q.market)?.side),
    ...ownAt(own, 'stop').map(() => 'coin' as const),
    ...(x?.stopped ?? []).map(({ side }) => side),
  ].filter((s): s is 'long' | 'short' | 'coin' => Boolean(s));
  const stopEndName = stopSides.length === 1 ? 'Ends at its stop loss' : 'End at their stop losses';
  return (
    <dl className="a-sum">
      <Pair name={now.apart ? 'The open wallet, before fees' : 'Everything, before fees'} t={tone(all)}>
        {sum(all)}
      </Pair>
      <Pair name="Your trades" t={tone(trades)}>
        {sum(trades)}
      </Pair>
      <Pair name="Your coins" t={tone(coins)}>
        {sum(coins)}
      </Pair>
      {!unread && sign(byIdeas) ? (
        <Pair name="Ideas and copies" t={tone(byIdeas)}>
          {sum(byIdeas)}
        </Pair>
      ) : null}
      {!unread && bare.length ? <Pair name="No price now, not counted">{bare.map((h) => h.asset).join(', ')}</Pair> : null}
      {stops ? <Pair name={stopEndName}>{stops}</Pair> : null}
      {targets ? <Pair name="Reach take profit">{targets}</Pair> : null}
      {fills ? <Pair name="Fill on the way">{fills}</Pair> : null}
      {unsaid ? <Pair name="Waiting order, not counted">{unsaid}</Pair> : null}
      {gone ? (
        <Pair name="Liquidation" t="down">
          {gone}
        </Pair>
      ) : null}
      {!unread && x.worst != null ? (
        <Pair name="At worst" t="down">
          {sum(x.worst)}
        </Pair>
      ) : null}
    </dl>
  );
}
/** What fills before the prices are there: "BTC buy at 46,860". A stop or a target that closes only a part stands here too, because the trade doesn’t end at it. */
export const onTheWay = (plug: Plug, { ends, own, opened }: Pick<If, 'ends' | 'own' | 'opened'>): string => {
  const at = (market: string | null, price: Dec): string => priced(market ? (marketsBy(plug).get(market) ?? null) : null, price);
  return [
    ...[...ends, ...opened].flatMap((e) =>
      (e.met ?? []).flatMap((x) => (x.what !== e.ends ? [`${baseOf(plug, e.market)} ${metNoun(x.what)} at ${at(e.market, x.price)}`] : [])),
    ),
    ...own.flatMap((c) =>
      c.met.flatMap((x) =>
        x.what === 'buy' || !c.ends ? [`${c.asset} coin, ${metNoun(x.what, 'coin')} at ${at(c.market, x.price)}`] : [],
      ),
    ),
  ].join(', ');
};
/** The markets where an order waits that would open a trade, and nobody can say what that makes. */
export const notCounted = (plug: Plug, { opened }: Pick<If, 'opened'>): string =>
  opened.flatMap((o) => (o.profit === null ? [baseOf(plug, o.market)] : [])).join(', ');
/** The coins that are all sold on the way there: at a stop, or by a sale that waited. */
export const ownAt = (own: If['own'], e: 'stop' | 'target'): string[] => own.flatMap((c) => (c.ends === e ? [`${c.asset} you own`] : []));
/** What their ideas hold that is closed at its stop on the way there. */
export const ideasAtStop = (stopped: If['stopped'] = []): string[] => stopped.map((one) => `${one.coin} of your ${kindOf(one)}`);
/** The words for a way down and a way up, as they are typed. */
export const FALLS =
    'falls?|fell|falling|drops?|dropped|dropping|sinks?|sank|crash(?:es|ed)?|dumps?|dumped|dips?|dipped|tanks?|tanked|plunges?|plunged|goes down|go down|went down|is down|down|loses?|lost',
  RISES = 'rises?|rose|rising|climbs?|climbed|pumps?|pumped|jumps?|jumped|soars?|soared|goes up|go up|went up|is up|up|gains?|gained';
/** The word and the sign together: "falls 5" and "falls -5" are one thing. Null where they say two. */
export function moveOf(down: boolean, up: boolean, said: string): number | null {
  const n = Number(said) / 100;
  if ((down && said.startsWith('+')) || (up && n < 0)) return null;
  return (down ? -Math.abs(n) : n) || null;
}
const EVERY = new RegExp(
  `^\\s*(?:what if|if)\\s+(?:everything|all(?: prices)?|every price|the market|prices)\\s+(?:(?:(${FALLS})|(${RISES})|moves?)\\s+)?(?:by\\s+)?([+-]?\\d+(?:\\.\\d+)?)\\s*(?:%|percent)?\\s*\\??\\s*$`,
  'i',
);
/** "what if everything falls 10%": the big line goes there by itself. Null for any other sentence, and beyond what it can show. */
export function whatIf(text: string): number | null {
  const m = EVERY.exec(inOurWords(text).replace(/−/g, '-')),
    n = m && moveOf(!!m[1], !!m[2], m[3]!);
  return n && Math.abs(n) <= 0.2 ? n : null;
}
