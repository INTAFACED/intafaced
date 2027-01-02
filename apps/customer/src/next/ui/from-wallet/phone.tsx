/**
 * "From my wallet" on the phone: a choice where somebody buys or sells a coin, its review, the page of one order, and what the wallet has allowed. What an
 * order can be and what is said of it are shared with the Mac (form.ts, acts.ts, words.ts).
 */
import { useCallback, useRef, useState, type JSX, type ReactNode } from 'react';
import { cmp } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import type { FromWallet, WalletAsk, WalletOrder } from '../../plug/from-wallet.ts';
import { buysWith } from '../../base/free-in.ts';
import { Face, Sign, useKnown, usePlug } from '../columns/kit.tsx';
import { useAsset } from '../columns/pieces.tsx';
import { pct } from '../columns/figure.ts';
import { Anew } from '../columns/sure.tsx';
import { Hold } from '../glass/hold.tsx';
import { Amount, AmountBegun, Chips, End, Fact, GoBar, SwapForm, Top } from '../phone/forms.tsx';
import { Line, Title } from '../phone/home.tsx';
import { afterLift, useOpens } from '../phone/opens.ts';
import { Pane } from '../phone/pool.tsx';
import { useAsking, WalletAsking } from '../pay/wallet-asks.tsx';
import { useFuelPrice, useNothingThere, useSureWallet, useWalletAct, useWalletOrder, useWalletPlace } from './acts.ts';
import { haveWords, useTradesFromWallet, useWalletForm, useWalletOrders } from './form.ts';
import { COSTS, EACH, LASTS, WHY } from './ways.ts';
import { Asks, Before, SaveWayHome } from './parts.tsx';
import {
  about,
  agreesTo,
  allows,
  asksOf,
  calledThere,
  emptyWords,
  liesOn,
  costsOf,
  cuts,
  DOES,
  eachWords,
  endsHow,
  endsToo,
  factsOf,
  GONE,
  fullDay,
  isOver,
  liesApart,
  meansOf,
  nameOf,
  orderFacts,
  raises,
  short,
  stateOf,
  sum,
  TAKES_AWAY,
  thereIs,
  titleOf,
  underOf,
  warns,
  GONE_NOW,
  WENT,
} from './words.ts';
import './from-wallet.css';

const FROM = [
  ['trading', 'From trading'],
  ['wallet', 'From my wallet'],
] as const;
/** Buying or selling a coin. Where the wallet can trade it itself, that is one choice over the same form. */
export function PhoneSwap({
  id,
  way,
  amount,
  first,
  from,
  at,
  alone,
}: {
  id: string;
  way: 'buy' | 'sell';
  amount?: string;
  first?: Dec;
  from?: 'wallet';
  at: number;
  /** The form that stands there where the wallet can't trade it. */ alone?: JSX.Element;
}): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    offered = useTradesFromWallet(a?.symbol),
    now = useKnown(plug.fromWallet?.now),
    account = useKnown(plug.account),
    // Whoever has dollars only in their wallet begins there. Nothing turns under the finger later.
    [where, take] = useState<'trading' | 'wallet' | null>(from ?? null),
    [begins] = useState<'trading' | 'wallet'>(() => {
      const free = buysWith(account),
        own = offered && now?.have['USDC'];
      return way === 'buy' && free && cmp(free, '0') <= 0 && own && cmp(own, '0') > 0 ? 'wallet' : 'trading';
    }),
    on = where ?? begins,
    wrote = useRef(false),
    begun = useCallback((): void => void (wrote.current = true), []),
    stood = useRef(false);
  // Once somebody began an amount its form stays, whatever becomes known of the wallet meanwhile (#23713). Two turns are left: the choice may come over a
  // form that stays the same one, and a form of the wallet goes once it is known that the wallet can't trade this coin.
  const last = plug.fromWallet ?? null,
    it = !wrote.current
      ? offered
      : stood.current
        ? (offered ?? (on === 'trading' || !now ? last : null))
        : on === 'trading' && !alone
          ? offered
          : null;
  stood.current = !!it;
  const within = (form: JSX.Element): JSX.Element => <AmountBegun.Provider value={begun}>{form}</AmountBegun.Provider>;
  if (!it || !a)
    return within(alone ?? <SwapForm id={id} way={way} {...(amount ? { amount } : {})} {...(first ? { first } : {})} at={at} />);
  const pick = (
    <div className="f-tabs" role="group" aria-label="Where the money comes from">
      {FROM.map(([k, w]) => (
        <button key={k} type="button" aria-pressed={on === k} onClick={() => take(k)}>
          {w}
        </button>
      ))}
    </div>
  );
  return within(
    on === 'wallet' ? (
      <WalletForm key={id} it={it} id={id} way={way} {...(amount ? { amount } : {})} {...(first ? { first } : {})} at={at} pick={pick} />
    ) : (
      <SwapForm id={id} way={way} {...(amount ? { amount } : {})} {...(first ? { first } : {})} at={at} from={pick} />
    ),
  );
}

const Row = ({ name, children }: { name: string; children: ReactNode }): JSX.Element => (
  <div className="f-row">
    <span>{name}</span>
    {children}
  </div>
);
function WalletForm({
  it,
  id,
  way: side,
  amount,
  first,
  at,
  pick,
}: {
  it: FromWallet;
  id: string;
  way: 'buy' | 'sell';
  amount?: string;
  first?: Dec;
  at: number;
  pick: ReactNode;
}): JSX.Element {
  const a = useAsset(id)!,
    open = useOpens(),
    f = useWalletForm(it, {
      coin: a.symbol,
      side,
      market: a.own ?? a.main,
      ...(amount ? { amount } : {}),
      ...(first ? { price: first } : {}),
    }),
    buys = side === 'buy',
    unit = buys ? 'USDC' : a.symbol,
    stops = f.trouble?.weight === 'stops',
    hasThere = haveWords(f.now, unit, thereIs);
  return (
    <>
      <div className="sh-body fw-form" data-way={f.way}>
        <Top
          face={<Face of={a.symbol} />}
          name={`${buys ? 'Buy' : 'Sell'} ${a.name ?? a.symbol}`}
          sub={buys ? 'Goes to your wallet' : 'Dollars go to your wallet'}
          market={a.own ?? a.main}
        />
        {pick}
        <Amount
          label={buys ? (f.way === 'repeat' ? 'Each order' : 'You pay') : 'You sell'}
          unit={buys ? '$' : a.symbol}
          text={f.text}
          set={f.type}
          share={f.part}
          pick={f.take}
          shares={
            f.way === 'repeat'
              ? [
                  ['5%', '0.05'],
                  ['10%', '0.1'],
                  ['25%', '0.25'],
                ]
              : [
                  ['25%', '0.25'],
                  ['50%', '0.5'],
                  ['75%', '0.75'],
                  ['All', '1'],
                ]
          }
          means={f.part && f.give ? short({ asset: unit, amount: f.give }) : null}
          wrong={stops && f.trouble?.field === 'amount' ? f.trouble.words : null}
          have={buys ? null : f.have}
        />
        <div className="f-tabs fw-ways" role="group" aria-label="When">
          {f.ways.map(([k, w]) => (
            <button key={k} type="button" aria-pressed={f.way === k} onClick={() => f.turn(k)}>
              {w}
            </button>
          ))}
        </div>
        {f.way === 'at price' || f.way === 'stop' ? (
          <>
            <div className="fw-price">
              <End
                name={f.way === 'stop' ? 'Stop price' : 'Limit price'}
                on={false}
                pick={() => {}}
                text={f.price}
                value={f.price}
                far={f.far ? pct(f.far, 1) : ''}
                set={f.setPrice}
                mark={f.mark}
              />
            </div>
            <Chips of={f.prices} on={f.price} set={f.setPrice} near />
            <Row name="Until">
              <Chips of={LASTS.map(([w, n]) => [w, String(n)] as const)} on={String(f.days)} set={(n) => f.setDays(Number(n))} />
            </Row>
          </>
        ) : f.way === 'repeat' ? (
          <>
            <Row name="Every">
              <Chips of={EACH.map(([k, w]) => [w, k] as const)} on={f.every} set={(k) => f.setEvery(k as typeof f.every)} />
            </Row>
            <div className="fw-times">
              <span>How many times</span>
              <button
                type="button"
                className="press"
                aria-label="Once less"
                disabled={f.times <= 2}
                onClick={() => f.setTimes(f.times - 1)}
              >
                −
              </button>
              <b aria-live="polite">{f.times} times</b>
              <button
                type="button"
                className="press"
                aria-label="Once more"
                disabled={f.times >= (f.now?.most.times ?? 52)}
                onClick={() => f.setTimes(f.times + 1)}
              >
                +
              </button>
            </div>
          </>
        ) : null}
        <div className="facts">
          {f.way === 'repeat' ? (
            <Fact name="Total">{f.together ? <b>{short({ asset: unit, amount: f.together })}</b> : '–'}</Fact>
          ) : (
            <Fact name={f.way === 'stop' ? 'Est. received if triggered' : 'Est. received'}>
              {f.gets ? <b>{about(f.gets)}</b> : f.reading ? 'Asking' : '–'}
            </Fact>
          )}
          {f.way === 'now' ? <Fact name="You get at least">{f.least ? about(f.least) : '–'}</Fact> : null}
        </div>
        <p className="f-say">{f.said ?? f.trouble?.words ?? f.noQuote ?? COSTS[f.way]}</p>
        {f.elsewhere && f.now?.network ? <p className="f-say">{liesOn(f.elsewhere, f.now.network)}</p> : null}
        {buys ? null : <p className="f-say">{calledThere(a.symbol, f.now)}</p>}
        {f.gift ? (
          <p className="f-say fw-gift">
            {emptyWords(f.now?.network)}{' '}
            <button type="button" className="press" disabled={f.busy} onClick={f.takeGift}>
              Put {f.gift.map(short).join(' and ')} in it
            </button>
          </p>
        ) : null}
        <div className="sh-end" />
      </div>
      <GoBar
        off={!f.ready}
        press={() => f.ask && open({ k: 'surewallet', ask: f.ask }, at)}
        step={f.step}
        note={
          f.proves
            ? 'One signature. Free, and it moves nothing.'
            : hasThere && f.now?.network
              ? `${hasThere} on ${f.now.network}`
              : hasThere
        }
        answer={stops ? f.trouble!.words : f.gets ? <>You get about {about(f.gets)}</> : null}
      >
        Review
      </GoBar>
    </>
  );
}

// ---------------------------------------------------------------- the review
export const PhoneSureWallet = (p: { ask: WalletAsk; at: number }): JSX.Element => (
  <Anew>
    <Sure {...p} />
  </Anew>
);
function Sure({ ask, at }: { ask: WalletAsk; at: number }): JSX.Element {
  /** See `Hold`. */
  const unsent = useRef(false);
  const open = useOpens(),
    s = useSureWallet(ask, (id) => afterLift(() => open({ k: 'fromwallet', id, sent: ask.coin }, at))),
    { r } = s,
    first = s.before[0],
    fuelPrice = useFuelPrice(),
    called = calledThere(ask.coin, useKnown(usePlug().fromWallet?.now));
  useAsking();
  return (
    <div className="sure fw-sure">
      <div className="s-head">
        <Face of={ask.coin} />
        <span>
          <b>{titleOf(ask)}</b>
          <small>
            {s.no
              ? s.unsure
                ? 'Unconfirmed'
                : 'Not ordered'
              : first
                ? 'Check this one first'
                : (s.asks ?? 'From your wallet. Review, then hold')}
          </small>
        </span>
      </div>
      {s.no ? <p className="lead warn">{s.no}</p> : first ? <Before of={s.before} /> : <p className="lead">{r ? agreesTo(r) : s.waits}</p>}
      {r && !first && warns(r) ? <p className="note warn">{warns(r)}</p> : null}
      {r ? (
        <div className="facts">
          {factsOf(r, fuelPrice).map(([k, v]) => (
            <Fact key={k} name={k}>
              {v}
            </Fact>
          ))}
        </div>
      ) : null}
      {r && !first && asksOf(r).length ? <Asks of={asksOf(r)} times={r.asks} /> : null}
      {r && !first ? <p className="note">{endsHow(r)}</p> : null}
      {r && !first && called ? <p className="note">{called}</p> : null}
      <div className="hold-box nodrag">
        <WalletAsking />
        {first ? (
          <div className="fw-before">
            <button type="button" className="go" onClick={() => open({ k: 'fromwallet', id: first.id }, at)}>
              Check it
            </button>
            <button type="button" className="press" onClick={s.goOn}>
              Place it again anyway
            </button>
          </div>
        ) : s.no && s.step ? (
          <button type="button" className="go" onClick={() => void s.step!.start()}>
            {s.step.words}
          </button>
        ) : (
          <Hold thumb off={!s.ready || s.state !== 'read'} unsent={s.state === 'read' ? unsent : undefined} go={s.go}>
            {s.state !== 'read' ? 'Check your wallet' : ask.side === 'buy' ? 'Hold to buy' : 'Hold to sell'}
          </Hold>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- one order
export function PhoneWalletOrder({ id, at }: { id: string; at: number }): JSX.Element {
  const x = useWalletOrder(id),
    a = useWalletAct(),
    open = useOpens();
  const allows = (
    <button type="button" className="press" onClick={() => open({ k: 'fromwallet' }, at)}>
      Wallet permissions
    </button>
  );
  if (x === undefined) return <p className="words">Reading it.</p>;
  const words = a.told(x),
    told = words ? (
      <p className="note warn" role="alert">
        {words}
      </p>
    ) : null;
  if (!x)
    return (
      <div className="sure fw-item">
        {told}
        <p className="note">{GONE_NOW}</p>
        <div className="fw-acts nodrag">{allows}</div>
      </div>
    );
  const [state, tone] = stateOf(x),
    means = meansOf(x),
    more = raises(x);
  return (
    <div className="sure fw-item">
      <div className="s-head">
        <Face of={x.coin} />
        <span>
          <b>{nameOf(x)}</b>
          <small>From your wallet</small>
        </span>
      </div>
      <div className="fw-sum">
        <b className={`fw-state ${tone}`}>{state}</b>
      </div>
      {means ? <p className={`note${tone === 'doubt' ? ' warn' : ''}`}>{means}</p> : null}
      <div className="facts">
        {orderFacts(x).map(([k, v]) => (
          <Fact key={k} name={k}>
            {v}
          </Fact>
        ))}
      </div>
      {x.each?.length ? <Times x={x} /> : null}
      {told}
      {more ? (
        <>
          <p className="note">{more.says}</p>
          <div className="fw-acts nodrag">
            <button type="button" className="press" disabled={!!a.busy} onClick={() => a.raise(x)}>
              {a.busy === 'raise' ? 'Check your wallet' : more.press}
            </button>
          </div>
        </>
      ) : null}
      <WalletAsking />
      {x.may.includes('go on') ? (
        <div className="hold-box nodrag">
          <Hold thumb off={!!a.busy} go={() => a.act(x, 'go on')}>
            {a.busy ? 'Check your wallet' : x.state === 'half way' ? 'Hold to continue' : 'Hold to retry'}
          </Hold>
        </div>
      ) : null}
      <div className="fw-acts nodrag">
        {(['stop', 'rule out', 'drop'] as const)
          .filter((k) => x.may.includes(k))
          .map((k) => (
            <button key={k} type="button" className="press" disabled={!!a.busy || a.went(x)} onClick={() => a.act(x, k)}>
              {a.busy === k ? 'Check your wallet' : DOES[k]}
            </button>
          ))}
        {x.proof ? (
          <a className="press" href={x.proof} target="_blank" rel="noreferrer">
            View on the network
          </a>
        ) : null}
        {allows}
      </div>
      {a.went(x) ? <p className="note">{WENT}</p> : costsOf(x) ? <p className="note">{costsOf(x)}</p> : null}
    </div>
  );
}
/** Every time of one that repeats. */
const Times = ({ x }: { x: WalletOrder }): JSX.Element => (
  <ol className="fw-each">
    {x.each!.map((e) => {
      const [words, tone] = eachWords(e, x.side === 'buy' ? x.coin : 'USDC');
      return (
        <li key={e.at}>
          <span>{fullDay(e.at)}</span>
          <b className={tone}>{words}</b>
        </li>
      );
    })}
  </ol>
);

// ---------------------------------------------------------------- what the wallet has going
/** One line of an order, in any list on the phone. */
export const WalletLine = ({ x }: { x: WalletOrder }): JSX.Element => (
  <Line
    className="fw-line"
    to={{ k: 'fromwallet', id: x.id }}
    face={<Face of={x.coin} />}
    name={nameOf(x)}
    sub={<span className={stateOf(x)[1]}>{underOf(x)}</span>}
    b={x.got ? sum(x.got) : undefined}
  />
);
/** On the page of a coin: the orders of it that the wallet still waits with. */
export function CoinWalletLines({ coin }: { coin: string }): JSX.Element | null {
  const all = useWalletOrders().filter((x) => x.coin === coin && !isOver(x));
  return all.length ? (
    <div className="fw-coin">
      <h3>From your wallet</h3>
      {all.map((x) => (
        <WalletLine key={x.id} x={x} />
      ))}
    </div>
  ) : null;
}
/** In the Money room, once there is something: the orders that still go, and the way to what the wallet allows. */
export function PhoneFromWallet(): JSX.Element | null {
  const p = useWalletPlace();
  if (!p) return null;
  const going = p.items.filter((x) => !isOver(x)),
    held = p.permits?.length ?? 0;
  return (
    <Pane className="from-wallet" label="From your wallet">
      <Title to={{ k: 'fromwallet' }}>From your wallet</Title>
      {p.has ? <p className="fw-holds">{p.has}</p> : null}
      {going.slice(0, 4).map((x) => (
        <WalletLine key={x.id} x={x} />
      ))}
      <Line
        to={{ k: 'fromwallet' }}
        face={<Sign of="wallet" />}
        name="Permissions"
        sub={
          p.permits === null || p.permits === undefined
            ? 'Not read right now'
            : held
              ? `${held === 1 ? 'One permission' : `${held} permissions`} for your orders`
              : 'No permissions'
        }
      />
    </Pane>
  );
}
/** Everything of it on one page: the orders, the permissions and how they end, and money that was put aside. */
export function PhoneWalletPlace(): JSX.Element {
  const p = useWalletPlace(),
    a = useWalletAct(),
    none = useNothingThere();
  if (!p) return <p className="words">{none}</p>;
  const spare = p.permits?.some((x) => x.needed !== null && cmp(x.needed, x.most) < 0),
    others = cuts(p.permits ?? []),
    too = endsToo(p.aside, p.items);
  return (
    <div className="sure fw-place">
      <div className="s-head">
        <Sign of="wallet" />
        <span>
          <b>From your wallet</b>
          <small>{p.has ?? WHY}</small>
        </span>
      </div>
      {p.now?.notes?.map((words) => (
        <p key={words} className="note warn">
          {words}
        </p>
      ))}
      {p.items.map((x) => (
        <WalletLine key={x.id} x={x} />
      ))}
      <h3>Permissions</h3>
      {p.permits?.length ? (
        <div className="facts">
          {p.permits.map((x) => {
            const [most, why] = allows(x);
            return (
              <div key={`${x.asset} ${x.for}`} className="fct">
                <span>
                  {x.asset === 'USDC' ? 'Dollars' : x.asset}
                  <small>{why}</small>
                </span>
                <b>{most}</b>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="note">{p.permits ? 'No permissions. Nothing can be taken from it.' : 'Can’t be read right now.'}</p>
      )}
      {a.bad ? (
        <p className="note warn" role="alert">
          {a.bad}
        </p>
      ) : null}
      {p.permits?.length ? (
        <>
          <div className="fw-acts nodrag">
            {spare ? (
              <button type="button" className="press" disabled={!!a.busy} onClick={() => a.allow('needed')}>
                {a.busy === 'needed' ? 'Check your wallet' : 'Revoke unused permissions'}
              </button>
            ) : null}
            <button type="button" className="press" disabled={!!a.busy} onClick={() => a.allow('nothing')}>
              {a.busy === 'nothing' ? 'Check your wallet' : 'Revoke all'}
            </button>
          </div>
          <p className="note">{TAKES_AWAY}</p>
          {others.each.length ? (
            <>
              <p className="note">{others.says}</p>
              <div className="fw-acts nodrag">
                {others.each.map(({ p: x, to, press }) => (
                  <button key={press} type="button" className="press" disabled={!!a.busy} onClick={() => a.cut(x, to)}>
                    {a.busy === `cut ${x.asset} ${x.for}` ? 'Check your wallet' : press}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </>
      ) : null}
      {p.aside.length ? (
        <>
          <h3>Can be withdrawn to your wallet</h3>
          <p className="note">{liesApart(p.aside)}</p>
          {too ? (
            <div className="fw-ends">
              <p className="note warn">{too.words}</p>
              {too.shown.map((x) => (
                <WalletLine key={x.id} x={x} />
              ))}
            </div>
          ) : null}
          <div className="fw-acts nodrag">
            <button type="button" className="press" disabled={!!a.busy} onClick={() => a.bringBack(p.aside)}>
              {a.busy === 'back' ? 'Check your wallet' : 'Withdraw to my wallet'}
            </button>
          </div>
        </>
      ) : null}
      <h3>If INTAFACED shuts down</h3>
      <p className="note">{GONE}</p>
      <div className="fw-acts nodrag">
        <SaveWayHome className="press" />
      </div>
    </div>
  );
}
