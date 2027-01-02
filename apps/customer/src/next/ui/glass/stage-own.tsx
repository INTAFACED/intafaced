import { ownedOf } from '../../base/owned-of.ts';
import { useCoinThere } from '../columns/beside.tsx';
import { CloseHalf, Reads } from '../columns/close-half.tsx';
import { groupReasons, halfOf } from '../columns/half.ts';
/** What stands beside the chart before anything is pressed: what you can do, what of it is yours, what waits, what it made you, and what is usual for it. */
import { NY_CLOSE, dayIn } from '../../base/day.ts';
import { alertStateLabel, hasPlace, isOpen, followsName } from '../../base/alerts.ts';
import { several, shareCovered } from '../../base/cover.ts';
import { leadsAtOnce } from '../../base/press.ts';
import { memo, useContext, useMemo, type JSX, type ReactNode } from 'react';
import { add, cmp, mul, neg, sub, toStep, toPixel } from '../../base/dec.ts';
import { boughtGain, boughtInADay, dayGainOf, gainOf } from '../../base/made.ts';
import { stopEntry } from '../../base/distance.ts';
import { atExit } from '../../base/exits.ts';
import { makes } from '../columns/cents.ts';
import { stopAction, stopCap } from '../../base/stop-words.ts';
import { coinsWithStops, heldIn, positionsWithExits, type Held } from '../../base/held.ts';
import { currentStop } from '../../base/held-now.ts';
import { NOT_YET, someRead } from '../../base/known.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Dec, MarketId, Owned } from '../../plug.ts';
import type { Asset, Facts } from '../../plug/markets.ts';
import { madeInCents } from '../../base/total.ts';
import { longOf } from '../columns/coin.tsx';
import { shareText, useShares } from '../columns/home.tsx';
import { Away, HouseIs, Left, Sign, day, everyTrade, plain, useKnown, useMarket, usePlug, when, useSomeRead } from '../columns/kit.tsx';
import { Off, useAsset, useCol, useStep } from '../columns/pieces.tsx';
import { cash, many, pct, priced, tone, whole, rough } from '../columns/figure.ts';
import { sells } from '../columns/can.ts';
import { isUnread, staysInWallet } from '../columns/can-pay.ts';
import { useIdeasAt } from '../columns/ideas-at.ts';
import { LateHere } from '../columns/late-here.tsx';
import { ReadyHere } from '../columns/ready-here.tsx';
import { ScanHere } from '../columns/scan-here.tsx';
import { mayLeave, useLeft } from '../columns/left.ts';
import { useNearest } from '../columns/nearest.ts';
import { coinRisks, placePage, type Page, leadsTo } from '../columns/trail.ts';
import { Track } from './parts.tsx';
import { Group, Line, Say, Tell } from './stage-parts.tsx';
import { useWalletHas } from '../from-wallet/form.ts';
import { walletSays } from '../from-wallet/words.ts';
import { CoinWalletOrders } from '../from-wallet/glass.tsx';
import { SOME, Why } from '../columns/state.tsx';
import { notKnownOf, useCoinUnread, useOnce, useSellUnread } from '../columns/state-move.tsx';

const WHERE = {
  wallet: 'in your wallet',
  trading: 'in trading',
  spending: 'to spend',
  protected: 'in protected money',
  ideas: 'with your ideas and copies',
  orders: 'in your wallet for orders',
  savings: 'in your savings',
} as const;
export function useGo(): (p: Page) => void {
  const h = useContext(HouseIs),
    c = useCol();
  return (p) => h.open(c.lane, c.at, '', p);
}

export function Own({ id }: { id: string }): JSX.Element | null {
  const plug = usePlug(),
    a = useAsset(id),
    go = useGo(),
    stranger = useKnown(plug.who)?.as === 'visitor',
    unread = useCoinUnread(a?.symbol),
    // Then nothing of theirs is on its way: it waits for them, and the button that opens the wallet is behind these.
    shut = !!useStep('wallet');
  const own = useWalletHas(a?.symbol);
  const lies = usePart(plug.holdings, (all) =>
    a
      ? all
          .filter((h) => h.asset === a.symbol)
          .map((h) => `${h.where}:${h.amount}:${h.onItsWay ?? ''}`)
          .join()
      : '',
  );
  usePart(plug.positions, (all) => {
    const found = a ? all.find((x) => a.markets.includes(x.market)) : undefined;
    return found ? `${found.market}:${found.size}` : '';
  });
  const { all: mine } = ownedOf(someRead(plug.holdings.read()), a?.symbol),
    /** What is between two places can't be sold or moved yet. */ lying = mine.filter((h) => !h.onItsWay),
    positions = someRead(plug.positions.read());
  const sell = !!a && sells(plug, a, lying),
    sellable = Boolean(a?.own || plug.money?.sale),
    unlooked = useSellUnread(a?.symbol),
    // What they own couldn't be read: "Sell" can still come, so its place before "Long" is kept for as long as the page is open.
    late = useOnce(unlooked && sellable && !sell && !shut && !stranger, id);
  if (!a) return null;
  const p = positions.find((x) => a.markets.includes(x.market)),
    can = !!a.own && a.group === 'crypto',
    name = a.name ?? a.symbol,
    stays = staysInWallet(plug, a, lying);
  // A long or a short belongs to the market his own trade is in, though more of it may be traded elsewhere.
  const market = p?.market ?? a.main,
    future = p?.market ?? a.future,
    // Whether "Sell" stands before the others hangs on what they own: until that is read, those keep their places free.
    waits = !shut && !late && lies.is === 'loading' && sellable,
    both = future ? 'trade its price in both directions' : null,
    act = (w: string, page: Page, t = ''): JSX.Element => (
      <button key={w} type="button" className={t} {...leadsAtOnce(() => go(page))}>
        {w}
      </button>
    );
  return (
    <>
      <nav className="s-do" aria-label="What you can do">
        {can ? act('Buy', { k: 'swap', id, way: 'buy' }) : null}
        {sell ? act('Sell', { k: 'swap', id, way: 'sell' }) : null}
        {late && !sell ? <Reads places={1} says={unlooked ? 'not read' : lies.is === 'loading' ? 'reading…' : 'none to sell'} /> : null}
        {waits ? <Reads places={future ? 3 : 1} /> : null}
        {future && !waits ? act('Long', { k: 'trade', id, market: future, side: 'long' }, 'up') : null}
        {future && !waits ? act('Short', { k: 'trade', id, market: future, side: 'short' }, 'down') : null}
        <button
          type="button"
          className="bell"
          aria-label="Set price alert"
          title="Set price alert"
          {...leadsAtOnce(() => go({ k: 'alert', id, market }))}
        >
          <Sign of="bell" />
        </button>
      </nav>
      <div className="own">
        <LateHere markets={a.markets} />
        <ScanHere markets={a.markets} />
        <ReadyHere markets={a.markets} review={(draft) => go({ k: 'sure', draft })} />
        <Risk a={a} primary={p?.market} />
        {!mine.length && !p && !stranger ? (
          <Why
            what="What you have of it"
            of={[plug.holdings, plug.positions]}
            none={
              unread
                ? notKnownOf(unread)
                : (walletSays(own, a.symbol, can) ??
                  `You have nothing of ${name} yet.${can ? ` Buy some to own it${both ? `, or ${both}` : ''}.` : both ? ` You can ${both}.` : ''}`)
            }
          />
        ) : null}
        {mine.length ? <Has a={a} /> : null}
        {mine.length && unread ? <p className="own-none">{unread}</p> : null}
        {stays && !isUnread(plug, 'trading', a.symbol) ? <p className="own-none">{stays}</p> : null}
        {p ? <TradeCard market={p.market} a={a} /> : null}
        <Waits a={a} />
        <CoinWalletOrders coin={a.symbol} />
        <CoinIdeas a={a} />
        <Usual a={a} />
        <Did a={a} />
        {a.about ? (
          <Group name="What it is">
            <p className="own-about">
              {a.about[0]} {a.about[1]}
            </p>
          </Group>
        ) : null}
        <More a={a} />
      </div>
    </>
  );
}

/** What an idea of theirs does with this coin, without them. A press opens that idea. */
function CoinIdeas({ a }: { a: Asset }): JSX.Element | null {
  const { all, unread, open } = useIdeasAt(a.markets);
  if (!all.length && !unread) return null;
  return (
    <Group className="ideas-here" name={all.length > 1 ? 'Your ideas trade it' : all.length ? 'Your idea trades it' : 'Your ideas'}>
      {all.map((x) => (
        <Line key={x.id} {...(open ? { press: () => open(x.id) } : {})} face={<Sign of="chart" />} name={x.name} more={x.says} />
      ))}
      {unread ? <Say>{unread}</Say> : null}
    </Group>
  );
}

/** What may go wrong with a trade of his here, in words, and the one press that makes it smaller. Nothing is sent before its review. */
function Risk({ a, primary }: { a: Asset; primary: string | undefined }): JSX.Element | null {
  const plug = usePlug(),
    { leave } = useLeft(plug),
    go = useGo(),
    all = coinRisks(plug, a.markets, useKnown(plug.positions), useKnown(plug.dangers) ?? []);
  if (!all.length) return null;
  return (
    <>
      {groupReasons(all, primary).map(({ key, reasons, fix: f }) => {
        const d = reasons[0]!;
        const other = f?.do === 'close' && f.share === '0.5' ? halfOf(plug, f.market, a.symbol) : null;
        const dismiss = reasons.filter(mayLeave);
        return (
          <div key={key} className="risk">
            <Sign of="warn" />
            <p>
              {reasons.map((reason) => (
                <span key={reason.kind}>{plain(reason.words)}</span>
              ))}
            </p>
            <nav>
              {f ? (
                <button type="button" onClick={() => go(leadsTo(plug, d.market!, f).page)}>
                  {f.do === 'close'
                    ? other
                      ? 'Close ' + other.amount
                      : 'Make it smaller'
                    : f.do === 'protect'
                      ? leadsTo(plug, d.market!, f).covers
                        ? 'Cover all of it'
                        : stopAction(true, positionsWithExits(plug.positions.read())?.find((x) => x.market === d.market)?.side)
                      : 'Repair it'}
                </button>
              ) : null}
              {dismiss.length ? (
                <button
                  type="button"
                  className="quiet"
                  title="Hide this until it changes"
                  onClick={() => dismiss.forEach((reason) => leave(reason))}
                >
                  {dismiss.length === 1 ? 'Leave it' : 'Leave these'}
                </button>
              ) : null}
            </nav>
          </div>
        );
      })}
    </>
  );
}

/** All of it that lies anywhere, as one figure. */
function Has({ a }: { a: Asset }): JSX.Element | null {
  const plug = usePlug(),
    go = useGo(),
    coin = coinsWithStops(useLive<readonly Owned[]>(plug.owned ?? NOT_YET))?.find((x) => x.asset === a.symbol),
    h = coin ? heldIn(coin.market, { positions: null, owned: [coin] }) : null,
    m = useMarket(a.main),
    holdings = useKnown(plug.holdings),
    part = useShares().find((x) => x.id === a.symbol),
    there = useCoinThere(a.symbol),
    unread = useCoinUnread(a.symbol);
  if (!holdings) return null;
  const { all: mine, worth: here } = ownedOf(holdings, a.symbol),
    says = here && add(here, ...there.map((x) => x.cents));
  if (!mine.length && !there.length) return null;
  const sum = (of: (h: (typeof mine)[number]) => Dec | null | undefined): Dec | null =>
      mine.length > 0 && mine.every((h) => of(h)) ? mine.map((h) => of(h)!).reduce((x, y) => add(x, y)) : null,
    worth = sum((h) => h.value),
    // All of it was bought within the last day, so its day is shorter than the price's, and the line below tells the same gain.
    since = mine.every(boughtInADay),
    made = sum((h) => (since && h.day ? boughtGain(h) : h.day)),
    share = made
      ? gainOf(
          worth,
          sum((h) => (since ? h.bought?.gain : dayGainOf(h))),
        )
      : null;
  return (
    <Group
      name={unread ? SOME : 'You own'}
      more={
        part?.tenths && part.value && cmp(part.value, (there.length ? says : worth) ?? '-1') === 0 && !mine.some((h) => h.aside)
          ? `${shareText(part)} of everything you have`
          : ''
      }
      className="has"
    >
      <div className="g-lead">
        <strong>{cash(says)}</strong>
        <span>
          {made ? <b className={tone(made)}>{cash(made, true)}</b> : null}
          {share ? <b className={tone(share, 4)}>{pct(share)}</b> : null}
          {made ? <>{since ? 'since you bought' : 'in 24h'}</> : null}
        </span>
      </div>
      <div className="has-where">
        {mine.map((h) => (
          <button key={`${h.where}${h.onItsWay ?? ''}`} type="button" onClick={() => go(placePage(h.where))}>
            <b>{many(h.amount)}</b> {a.symbol} {h.onItsWay ? 'on its way' : WHERE[h.where]}
            {h.bought ? (
              <span>
                {' '}
                bought at {priced(m, h.bought.price)}, <b className={tone(boughtGain(h))}>{cash(boughtGain(h), true)}</b>
              </span>
            ) : null}
          </button>
        ))}
        {there.map((x) => (
          <button key={x.id} type="button" onClick={() => go({ k: 'worth' })}>
            <b>{many(x.amount)}</b> {a.symbol} {x.name[0]!.toLowerCase() + x.name.slice(1)}
          </button>
        ))}
      </div>
      {h ? (
        <div className="t-ends">
          <End h={h} a={a} what="stop" />
          <End h={h} a={a} what="target" />
        </div>
      ) : null}
      {coin?.failed ? (
        <Say warn>{`Your stop loss at ${priced(m, coin.failed.stop)} was reached and it didn’t sell. ${plain(coin.failed.words)}`}</Say>
      ) : null}
    </Group>
  );
}

/** One of the two ends of what he has: where it is and what it brings. A press on it moves it. */
function End({ h, a, what }: { h: Held; a: Asset; what: 'stop' | 'target' }): JSX.Element {
  const go = useGo(),
    m = useMarket(h.market),
    c = what === 'stop' ? currentStop(h) : null,
    /** Its take profit fired and still fills. What waits behind it is the next one. */
    filling = what === 'target' ? h.targetFired : undefined,
    e = h.read === 'known' && !filling ? h[what] : null,
    split = several(h, what),
    last = h.read === 'old' && !filling ? h[what] : null,
    brings = split || c?.is === 'late' ? null : (atExit(e) ?? (h.coin ? (e?.open ?? null) : null)),
    bare = !!e && brings === null,
    none = c ? c.is === 'none' : !e && !filling && h.read === 'known',
    part = c?.is === 'part' ? shareCovered(c, h.size) : null;
  return (
    <button type="button" className={`t-end${none ? ' none' : ''}`} onClick={() => go({ k: 'exit', id: a.id, market: h.market, what })}>
      <span>
        {what === 'stop' ? stopCap(h.coin ? 'coin' : h.side) : 'Take profit'}
        {e && !bare ? (
          <>
            {' '}
            <b>{priced(m, e.trigger)}</b>
          </>
        ) : null}
      </span>
      <strong className={e ? tone(brings) : what === 'stop' && (none || c?.is === 'fired' || !!last) ? 'warn' : ''}>
        {bare ? (
          split ? (
            `first at ${priced(m, e.trigger)}`
          ) : (
            priced(m, e.trigger)
          )
        ) : e ? (
          <>
            {makes(brings)} <i>{e.ahead ? 'from now' : 'from entry'}</i>
          </>
        ) : last ? (
          `${priced(m, last.trigger)}, not checked`
        ) : filling ? (
          `fired, ${many(filling.left, 8)} ${a.symbol} left`
        ) : c?.is === 'fired' ? (
          'fired, not done yet'
        ) : none ? (
          what === 'stop' ? (
            stopAction(false, h.coin ? 'coin' : h.side)
          ) : (
            'Set take profit'
          )
        ) : (
          'Not known'
        )}
      </strong>
      <small>
        {c?.is === 'late' ? (
          <b className="warn">liquidates first</b>
        ) : c?.is === 'unsure' ? (
          <b className="warn">may not hold</b>
        ) : e ? (
          <>
            <Off id={h.market} to={e.trigger} />
            {part ? <b className="warn">, for {part} of it</b> : ''}
          </>
        ) : filling && h.target && h.read === 'known' ? (
          `next at ${priced(m, h.target.trigger)}`
        ) : none ? (
          what === 'stop' ? (
            'all of it can go'
          ) : (
            'none yet'
          )
        ) : (
          ''
        )}
      </small>
    </button>
  );
}

/** An open trade on its way between its two ends. Each end says what it brings, and a press on it moves it. */
export function TradeCard({
  market,
  a,
  quiet,
  borrowed,
}: {
  market: MarketId;
  a: Asset | null;
  /** Beside a form: only how it stands. */ quiet?: boolean;
  borrowed?: boolean;
}): JSX.Element | null {
  const plug = usePlug(),
    go = useGo(),
    p = positionsWithExits(useLive(plug.positions))?.find((x) => x.market === market),
    m = useMarket(market);
  if (!p || !a) return null;
  const h = heldIn(market, { positions: [p], owned: null })!;
  const cell = (n: string, v: ReactNode, t = ''): JSX.Element => (
    <div>
      <dt>{n}</dt>
      <dd className={t}>{v}</dd>
    </div>
  );
  return (
    <Group
      name={
        <>
          {borrowed ? 'Account ·' : 'Your'} <span className={p.side}>{p.side}</span> {p.leverage}×
        </>
      }
      more={`${many(p.size)} ${a.symbol}, ${whole(p.value)}`}
      className="t-card"
    >
      <div className="g-lead">
        <strong className={tone(madeInCents(p))}>{cash(madeInCents(p), true)}</strong>
        <span>
          <b className={tone(p.share, 3)}>{pct(p.share, 1)}</b>
        </span>
        {quiet ? null : (
          <nav>
            <CloseHalf market={market} symbol={a.symbol} go={go} />
            <button type="button" onClick={() => go({ k: 'sure', draft: { do: 'close', market, share: '1', kind: 'market' } })}>
              Close
            </button>
            {plug.shared ? (
              <button type="button" onClick={() => go({ k: 'share', market })}>
                Share
              </button>
            ) : null}
          </nav>
        )}
      </div>
      {quiet ? null : (
        <>
          <Track id={market} />
          <div className="t-ends">
            <End h={h} a={a} what="stop" />
            <End h={h} a={a} what="target" />
          </div>
        </>
      )}
      <dl className="cells">
        {cell('Entry price', priced(m, p.entry))}
        {cell('Liquidation', p.liquidation ? priced(m, p.liquidation) : p.noLiquidation ? 'None at this size' : 'Not known')}
        {p.carry && !quiet
          ? cell(
              'Next funding',
              <>
                <span className={tone(p.carry.amount)}>{cash(p.carry.amount, true)}</span>
              </>,
            )
          : null}
        {p.paid ? cell('It cost so far', cash(neg(add(p.paid.fees, p.paid.funding)), true)) : null}
        {quiet || !p.carry ? null : cell('Funding comes', <Left to={p.carry.next} />)}
        {quiet || !p.openedAt ? null : cell('Open since', when(p.openedAt))}
      </dl>
      {quiet || !plug.deal ? null : <Line to={{ k: 'deal', market, id: null }} face={<Sign of="chart" />} name="Trade history" />}
      {quiet || p.marginMode !== 'isolated' ? null : <OwnMargin id={a.id} market={market} margin={p.margin} />}
    </Group>
  );
}

/** The money behind a trade that has its own. */
function OwnMargin({ id, market, margin }: { id: string; market: MarketId; margin: Dec }): JSX.Element {
  return <Line to={{ k: 'margin', id, market }} name="Its own margin" more="put more in, or take some out" a={cash(margin)} />;
}
/** Orders and alerts, from the highest price to the lowest, with the price of now between them: the same ladder as on the chart. */
function Waits({ a }: { a: Asset }): JSX.Element | null {
  const plug = usePlug(),
    m = useMarket(a.main),
    orders = useSomeRead(plug.orders).filter((o) => a.markets.includes(o.market) && o.role !== 'stop' && o.role !== 'target'),
    alerts = (useKnown(plug.daily?.alerts)?.list ?? []).filter((x) => a.markets.includes(x.market) && hasPlace(x));
  const all: { id: string; at: Dec | null; el: JSX.Element }[] = [
    ...orders.map((o) => {
      const at = o.trigger ?? o.price;
      return {
        id: o.id,
        at,
        el: (
          <Line
            key={o.id}
            to={{ k: 'order', id: o.id }}
            face={<i className={`side-dot ${o.side === 'buy' ? 'up' : 'down'}`} />}
            name={`${o.side === 'buy' ? 'Buy' : 'Sell'} ${many(o.size)}`}
            {...(stopEntry(o)
              ? { more: 'Stop entry' }
              : typeof o.filled !== 'string'
                ? { more: `${many(o.filled.remaining)} left · Fill unknown` }
                : cmp(o.filled, '0') > 0
                  ? { more: `${many(o.filled)} done` }
                  : {})}
            a={priced(m, at)}
            b={at ? <Away id={o.market} to={at} /> : ''}
          />
        ),
      };
    }),
    ...alerts.map((x) => ({
      id: x.id,
      at: x.on ? null : x.price,
      el: (
        <Line
          key={x.id}
          to={{ k: 'alert', id: a.id, market: x.market }}
          face={<Sign of="bell" />}
          name={x.on ? followsName(x.on) : (x.note ?? 'Price alert')}
          {...(isOpen(x) ? { more: alertStateLabel(x) } : {})}
          a={x.on ? '' : priced(m, x.price)}
          b={x.on ? '' : <Away id={x.market} to={x.price} />}
        />
      ),
    })),
  ].sort((x, y) => Number(y.at ?? -1) - Number(x.at ?? -1));
  const { shown, left, open } = useNearest(a.main, all);
  return all.length ? (
    <Group name="Waits for its price" more="how far">
      {shown.map((x) => x.el)}
      {left ? (
        <Line
          press={open}
          face={<i className="side-dot" style={{ visibility: 'hidden' }} />}
          name={`${many(String(left))} more, further away`}
        />
      ) : null}
    </Group>
  ) : null;
}

/** What is usual for it, and where it stands in that now: the bar is where 8 of 10 days, weeks and months ended. */
export const Usual = memo(function Usual({ a }: { a: Asset }): JSX.Element | null {
  const plug = usePlug(),
    facts = useKnown(plug.daily?.facts?.(a.id)),
    f = useKnown(plug.daily?.board)?.rows[a.id];
  if (!facts?.usual.length) return null;
  const { move, closed } = dayIn(f),
    now: Record<number, Dec | null | undefined> = { 1: move, 7: f?.week, 30: f?.month },
    word: Record<number, string> = { 1: 'Day', 7: 'Week', 30: 'Month' },
    span = closed === null ? 'the last 24h' : NY_CLOSE,
    times = Number(f?.times ?? 0);
  return (
    <Group
      name="How it moves"
      more={times ? (times >= 1.5 ? `${span}: ${times.toFixed(1)} times a usual day` : `${span} like any day`) : ''}
      className="usual"
    >
      {facts.usual.map((u) => {
        const lo = toPixel(u.low),
          hi = toPixel(u.high),
          v = now[u.days],
          n = v === null || v === undefined ? null : Number(v),
          reach = Math.max(Math.abs(lo), Math.abs(hi), Math.abs(n ?? 0)) * 1.06,
          at = (x: number): number => 50 + (x / reach) * 50,
          out = n !== null && (n < lo || n > hi);
        return (
          <div key={u.days} title={`8 of 10 ended between ${pct(u.low, 1)} and ${pct(u.high, 1)}`}>
            <span>{word[u.days] ?? `${u.days} days`}</span>
            <i className="u-way">
              <i className="u-band" style={{ left: `${at(lo)}%`, right: `${100 - at(hi)}%` }} />
              <i className="u-zero" />
              {n === null ? null : <i className={`u-now${out ? ' out' : ''}`} style={{ left: `${at(n)}%` }} />}
            </i>
            <b className={tone(v, 4)}>{pct(v, 1)}</b>
          </div>
        );
      })}
      <p>Bar: the middle 80% of past moves</p>
    </Group>
  );
});

/** So many stretches after each other have to lie in what was read, before they say what one usually does. */
const APART = 10;
/**
 * The stretches that the past really carries, and how many days that past is. Three months hold three months one after the other: in a market that only
 * fell they said "−$160 to −$85, 8 of 10 times" of $500, as if a loss were certain.
 */
export function carried(usual: readonly Facts['usual'][number][]): { rows: Facts['usual']; days: number } | null {
  const rows = usual.filter((u) => u.count + u.days >= APART * u.days);
  return rows.length ? { rows, days: Math.max(...rows.map((u) => u.count + u.days)) } : null;
}
/** What this much of it usually does in a day, a week and a month, in dollars and on one scale, so that he sees what waiting means before he pays. */
export function Could({
  a,
  worth,
  short,
  least,
}: {
  a: Asset;
  worth: Dec;
  /** It earns when the price falls. */ short?: boolean;
  /** A trade with borrowed money ends before it costs more than this. */ least?: Dec | null;
}): JSX.Element | null {
  const plug = usePlug(),
    facts = useKnown(plug.daily?.facts?.(a.id));
  const told = carried(facts?.usual ?? []);
  if (!told || !Number(worth)) return null;
  const word: Record<number, string> = { 1: 'In a day', 7: 'In a week', 30: 'In a month' },
    rows = told.rows.map((u) => {
      const lo = mul(worth, u.low, 'half-up'),
        hi = mul(worth, u.high, 'half-up');
      const worst = short ? neg(hi) : lo;
      return { days: u.days, lo: least && cmp(worst, least) < 0 ? least : worst, hi: short ? neg(lo) : hi };
    }),
    most = Math.max(1e-9, ...rows.flatMap((r) => [Math.abs(Number(r.lo)), Math.abs(Number(r.hi))]));
  return (
    <Group
      name={`What ${cash(Number(worth) >= 100 ? toStep(worth, '1', 'half-up') : worth).replace(/\.00$/, '')} could do`}
      more={`8 of 10 times, last ${told.days} days`}
      className="could"
    >
      {rows.map((r) => (
        <div key={r.days}>
          <span>{word[r.days] ?? `In ${r.days} days`}</span>
          <b className={tone(r.lo)}>{cash(r.lo, true)}</b>
          <i>
            <i className="down" style={{ width: `${(Math.max(0, -Number(r.lo)) / most) * 50}%` }} />
            <i className="up" style={{ width: `${(Math.max(0, Number(r.hi)) / most) * 50}%` }} />
          </i>
          <b className={tone(r.hi)}>{cash(r.hi, true)}</b>
        </div>
      ))}
    </Group>
  );
}

/** So many trades that are over have a line of their own. */
const LISTED = 12;
const Together = ({ of }: { of: Dec }): JSX.Element => <span className={tone(of)}>{cash(of, true)}</span>;
/** Every trade that is over, as one small bar: up when it won. */
function Did({ a }: { a: Asset }): JSX.Element | null {
  const plug = usePlug(),
    did = useKnown(plug.daily?.did?.(a.id)),
    all = useKnown(everyTrade(plug)),
    trades = useMemo(() => (all ?? []).filter((t) => a.markets.includes(t.market)), [all, a]);
  const sold = did?.sold ?? null,
    dark = !!did?.unread?.includes('coins');
  if (!did || !(did.trades || sold || dark)) return null;
  const bars = trades.slice(0, 32).reverse(),
    most = Math.max(1, ...bars.map((t) => Math.abs(Number(t.result)))),
    /** With one trade its result is the sum, the best and the worst at once: it is said a single time, with its day. */
    one = did.trades === 1 ? (trades[0] ?? null) : null,
    listed = one ? [] : trades.slice(0, trades.length > LISTED ? LISTED - 1 : LISTED),
    others = one ? 0 : did.trades - listed.length;
  const what = (t: (typeof trades)[number]): JSX.Element => (
    <>
      {t.side === 'long' ? 'Long' : 'Short'} {many(t.size, 4)}
      <small>
        {t.ended === 'by hand' || t.ended === 'unknown'
          ? ''
          : t.ended === 'liquidation'
            ? 'liquidated'
            : t.ended === 'stop'
              ? 'at stop loss'
              : 'at take profit'}
      </small>
    </>
  );
  return (
    <Group
      name="Realized PnL"
      more={one ? `1 ended, ${when(one.closedAt)}` : did.trades ? `${did.trades} ended, ${did.won} won` : undefined}
      className="did"
    >
      {sold || dark ? (
        <div className="g-lead">
          {sold ? <strong className={tone(sold)}>{cash(sold, true)}</strong> : <strong className="dim">Not known</strong>}
          <span>{sold ? `on the ${a.symbol} you sold, fees inside` : `for the ${a.symbol} you sold: some of it wasn’t bought here`}</span>
        </div>
      ) : null}
      {did.trades ? (
        <div className="g-lead">
          <strong className={tone(did.closed)}>{cash(did.closed, true)}</strong>
          <span>
            {one ? what(one) : null}
            {did.best && did.trades > 1 ? (
              <>
                best <b className={tone(did.best)}>{rough(did.best)}</b>
              </>
            ) : null}
            {did.worst && did.trades > 1 ? (
              <>
                worst <b className={tone(did.worst)}>{rough(did.worst)}</b>
              </>
            ) : null}
          </span>
        </div>
      ) : null}
      {bars.length > 2 ? (
        <div className="did-bars" aria-hidden>
          {bars.map((t) => {
            const v = Number(t.result),
              h = Math.max(6, Math.sqrt(Math.abs(v) / most) * 100);
            return (
              <i
                key={t.id}
                title={`${t.side === 'long' ? 'Long' : 'Short'} ${many(t.size, 4)}, ${when(t.closedAt)}: ${cash(t.result, true)}`}
                className={v < 0 ? 'down' : 'up'}
              >
                <b style={{ height: `${h / 2}%` }} />
              </i>
            );
          })}
        </div>
      ) : null}
      <div className="did-list">
        {listed.map((t) => (
          <Tell key={t.id} name={what(t)} was={when(t.closedAt)}>
            <span className={tone(t.result)}>{cash(t.result, true)}</span>
          </Tell>
        ))}
        {listed.length && others > 0 ? (
          <Tell name={`${others} earlier`} was="">
            <Together of={sub(did.closed, add('0', ...listed.map((t) => t.result)))} />
          </Tell>
        ) : null}
      </div>
    </Group>
  );
}
/** What else is known of it. */
function More({ a }: { a: Asset }): JSX.Element | null {
  const plug = usePlug(),
    m = useMarket(a.main),
    f = useKnown(plug.daily?.board)?.rows[a.id],
    facts = useKnown(plug.daily?.facts?.(a.id)),
    on = (t: number): string => `${day(t)} ${new Date(t).getFullYear()}`;
  if (!f) return null;
  return (
    <Group name="Its past" className="past">
      {f.top ? (
        <Tell name="Highest ever" was={on(f.top.at)}>
          {priced(m, f.top.price)}
        </Tell>
      ) : null}
      {facts?.best ? (
        <Tell name="Best day, to its high" was={on(facts.best.at)}>
          <span className="up">{pct(facts.best.change, 1)}</span>
        </Tell>
      ) : null}
      {facts?.worst ? (
        <Tell name="Worst day, to its low" was={on(facts.worst.at)}>
          <span className="down">{pct(facts.worst.change, 1)}</span>
        </Tell>
      ) : null}
      {f.carry ? (
        <Tell open name={longOf(f.carry)} was="a day">
          <span className={tone(neg(f.carry))}>{cash(neg(f.carry), true)}</span>
        </Tell>
      ) : null}
      {f.listed ? <Tell name="Trades here since">{on(f.listed)}</Tell> : null}
    </Group>
  );
}
