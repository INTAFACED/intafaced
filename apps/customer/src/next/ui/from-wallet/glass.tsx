/**
 * "From my wallet" on the Mac: a choice in the form beside the chart, its review in the place of the form, the page of one order, and what the wallet has
 * allowed. What an order can be and what is said of it are shared with the phone (form.ts, acts.ts, words.ts).
 */
import { useRef, useState, type JSX, type ReactNode } from 'react';
import { buysWith } from '../../base/free-in.ts';
import { cmp, mul, round, toStep } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import type { FromWallet, WalletAsk, WalletOrder } from '../../plug/from-wallet.ts';
import { useMarks } from '../columns/coin.tsx';
import { Face, Sign, useKnown, useOpen, usePlug } from '../columns/kit.tsx';
import { useAsset } from '../columns/pieces.tsx';
import { Anew } from '../columns/sure.tsx';
import { Hold } from '../glass/hold.tsx';
import { Lens } from '../glass/parts.tsx';
import { Pane } from '../glass/pool.tsx';
import { Form, Head, SwapForm, useAsk } from '../glass/stage-forms.tsx';
import { others, useShown } from '../glass/stage-lines.ts';
import { Big, Group, Line, Picks, Press, Say, Small, Tell, useAfter, useGoing } from '../glass/stage-parts.tsx';
import { useAsking, WalletAsking } from '../pay/wallet-asks.tsx';
import { useFuelPrice, useNothingThere, useSureWallet, useWalletAct, useWalletOrder, useWalletPlace } from './acts.ts';
import { haveWords, useTradesFromWallet, useWalletForm, useWalletOrders } from './form.ts';
import { Asks, Before, SaveWayHome } from './parts.tsx';
import { COSTS, EACH, LASTS, WHY } from './ways.ts';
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

type From = 'trading' | 'wallet';
type Side = 'buy' | 'sell';
interface Swap {
  id: string;
  way: Side;
  amount?: string;
  at?: Dec;
  from?: 'wallet';
}
/** Buying or selling a coin. Where the wallet can trade it itself, that is one choice over the same form. */
export function GlassSwap({ id, way: first, amount, at, from }: Swap): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    it = useTradesFromWallet(a?.symbol),
    now = useKnown(it?.now),
    account = useKnown(plug.account),
    [side, turn] = useState<Side>(first),
    // Whoever has dollars only in their wallet begins there. Nothing turns under the hand later.
    [begins] = useState<From>(() => {
      const free = buysWith(account),
        own = now?.have['USDC'];
      return first === 'buy' && free && cmp(free, '0') <= 0 && own && cmp(own, '0') > 0 ? 'wallet' : 'trading';
    }),
    [where, take] = useState<From | null>(from ?? null),
    on = where ?? begins,
    typed = side === first ? { ...(amount ? { amount } : {}), ...(at ? { at } : {}) } : {};
  if (!it || !a) return <SwapForm id={id} way={first} {...(amount ? { amount } : {})} {...(at ? { at } : {})} />;
  const pick = (
    <Lens<From>
      label="Pay from"
      of={[
        ['trading', 'From trading'],
        ['wallet', 'From my wallet'],
      ]}
      on={on}
      set={take}
    />
  );
  return on === 'wallet' ? (
    <WalletForm key={side} it={it} id={id} side={side} turn={turn} pick={pick} {...typed} />
  ) : (
    <SwapForm id={id} way={side} {...typed} pick={pick} turned={turn} />
  );
}

function WalletForm({
  it,
  id,
  side,
  turn,
  pick,
  amount,
  at,
}: {
  it: FromWallet;
  id: string;
  side: Side;
  turn(to: Side): void;
  pick: ReactNode;
  amount?: string;
  at?: Dec;
}): JSX.Element {
  const a = useAsset(id)!,
    market = a.own ?? a.main,
    f = useWalletForm(it, {
      coin: a.symbol,
      side,
      market,
      ...(amount ? { amount } : {}),
      ...(at ? { price: at } : {}),
    }),
    marks = useMarks(a),
    [asked, ask, back] = useAsk<WalletAsk>(),
    buys = side === 'buy',
    unit = buys ? 'USDC' : a.symbol,
    stops = f.trouble?.weight === 'stops',
    waits = f.way === 'at price' || f.way === 'stop',
    go = (): void => {
      if (f.ask && f.ready) ask(f.ask);
    },
    stepped = (p: Dec): Dec => (f.market ? toStep(p, f.market.priceStep(p), 'half-up') : p),
    part = (k: Dec): Dec => (f.have ? round(mul(f.have, k, 'floor'), buys ? 2 : 8, 'floor') : '');
  useShown({
    market,
    press:
      asked || !waits
        ? undefined
        : (p) => {
            f.setPrice(stepped(p));
          },
    lines: [
      ...others(marks),
      ...(waits && f.price
        ? [
            {
              id: 'new:at',
              price: f.price,
              word: f.way === 'stop' ? 'Sells here' : buys ? 'Buys here' : 'Sells here',
              kind: 'new' as const,
              bright: true,
              drag: asked ? undefined : (p: Dec) => f.setPrice(stepped(p)),
            },
          ]
        : []),
    ],
  });
  return (
    <Form asked={!!asked} review={asked ? <SureWallet ask={asked} back={back} /> : null}>
      <Head more={<small>{buys ? 'Goes to your own wallet' : 'Dollars go to your own wallet'}</small>}>
        <Lens<Side>
          label="Which way"
          of={[
            ['buy', 'Buy'],
            ['sell', 'Sell'],
          ]}
          on={side}
          set={turn}
        />
      </Head>
      {pick}
      <Big
        label={buys ? (f.way === 'repeat' ? 'Each order' : 'You pay') : 'You sell'}
        dollars={buys}
        {...(buys ? {} : { unit: a.symbol })}
        counts={buys ? 'dollars' : { most: f.have }}
        value={f.text}
        set={f.type}
        go={go}
        wrong={stops && f.trouble?.field === 'amount'}
        under={
          <>
            <span>
              {f.together ? (
                <>
                  Total <b>{short({ asset: unit, amount: f.together })}</b>
                </>
              ) : f.gets ? (
                <>
                  You get about <b>{about(f.gets)}</b>
                </>
              ) : f.reading ? (
                'Getting a price'
              ) : (
                ' '
              )}
            </span>
            <span>{haveWords(f.now, unit, thereIs)}</span>
          </>
        }
      />
      <Picks
        label="How much"
        on={f.text}
        of={
          f.way === 'repeat'
            ? [
                ['$10', '10'],
                ['$25', '25'],
                ['$50', '50'],
                ['$100', '100'],
              ]
            : [
                ['A quarter', part('0.25')],
                ['Half', part('0.5')],
                [buys ? 'All dollars' : 'All of it', part('1')],
              ]
        }
        set={f.type}
      />
      <Lens label="When" of={f.ways} on={f.way} set={f.turn} />
      {waits ? (
        <>
          <Small label={f.way === 'stop' ? 'Stop price' : 'Limit price'} dollars value={f.price} near={f.mark} set={f.setPrice} go={go} />
          <Picks label="Distance from market" of={f.prices} on={f.price} set={f.setPrice} near />
          <div className="fw-row">
            <span>Until</span>
            <Picks
              label="Until when"
              of={LASTS.map(([w, n]) => [w, String(n)] as const)}
              on={String(f.days)}
              set={(n) => f.setDays(Number(n))}
            />
          </div>
        </>
      ) : f.way === 'repeat' ? (
        <>
          <div className="fw-row">
            <span>Every</span>
            <Picks
              label="How often"
              of={EACH.map(([k, w]) => [w, k] as const)}
              on={f.every}
              set={(k) => {
                const to = EACH.find(([x]) => x === k)?.[0];
                if (to) f.setEvery(to);
              }}
            />
          </div>
          <div className="fw-row">
            <span>In all</span>
            <Picks
              label="Number of orders"
              of={[4, 12, 26, 52].filter((n) => n <= (f.now?.most.times ?? 52)).map((n) => [`${n} times`, String(n)] as const)}
              on={String(f.times)}
              set={(n) => f.setTimes(Number(n))}
            />
          </div>
        </>
      ) : null}
      {f.said || f.trouble || f.noQuote ? (
        <Say warn>{f.said ?? f.trouble?.words ?? f.noQuote}</Say>
      ) : (
        <Say>{f.proves ? 'One signature verifies that this wallet is yours. Free, and it moves nothing.' : COSTS[f.way]}</Say>
      )}
      {f.elsewhere && f.now?.network ? <Say>{liesOn(f.elsewhere, f.now.network)}</Say> : null}
      {!buys && calledThere(a.symbol, f.now) ? <Say>{calledThere(a.symbol, f.now)}</Say> : null}
      <Press press={go} off={!f.ready} step={f.step}>
        {f.give ? 'Review' : 'Enter an amount'}
      </Press>
      {f.gift ? (
        <Say>
          {emptyWords(f.now?.network)}{' '}
          <button type="button" className="fw-link" disabled={f.busy} onClick={f.takeGift}>
            Put {f.gift.map(short).join(' and ')} in it
          </button>
        </Say>
      ) : null}
      {f.now?.network || (f.least && f.give) ? (
        <div className="tells">
          {f.least && f.give ? <Tell name="You get at least">{about(f.least)}</Tell> : null}
          {f.now?.network ? <Tell name="It trades on">{f.now.network}</Tell> : null}
        </div>
      ) : null}
    </Form>
  );
}

// ---------------------------------------------------------------- the review
export const SureWallet = (p: { ask: WalletAsk; back(): void }): JSX.Element => (
  <Anew>
    <Sure {...p} />
  </Anew>
);
function Sure({ ask, back }: { ask: WalletAsk; back(): void }): JSX.Element {
  /** See `Hold`. */
  const unsent = useRef(false);
  const after = useAfter(),
    open = useOpen(),
    a = useAsset(ask.coin),
    s = useSureWallet(ask, (id) => after({ k: 'fromwallet', id }, a ? { k: 'coin', id: a.id } : null)),
    { r } = s,
    first = s.before[0],
    fuelPrice = useFuelPrice(),
    called = calledThere(ask.coin, useKnown(usePlug().fromWallet?.now));
  useAsking();
  useGoing(s.state === 'sending');
  return (
    <div className="form review fw-sure">
      <header className="r-lead">
        <p className="r-title">
          <Face of={ask.coin} />
          <b>{titleOf(ask)}</b>
        </p>
        {s.no ? <Say warn>{s.no}</Say> : first ? <Before of={s.before} /> : <Say>{r ? agreesTo(r) : s.waits}</Say>}
        {r && !first && warns(r) ? <Say warn>{warns(r)}</Say> : null}
      </header>
      {r ? (
        <div className="tells">
          {factsOf(r, fuelPrice).map(([k, v]) => (
            <Tell key={k} name={k}>
              {v}
            </Tell>
          ))}
        </div>
      ) : null}
      {r && !first && asksOf(r).length ? <Asks of={asksOf(r)} times={r.asks} /> : null}
      {r && !first ? <Say>{endsHow(r)}</Say> : null}
      {r && !first && called ? <Say>{called}</Say> : null}
      <div className="r-foot">
        <WalletAsking />
        {first ? (
          <>
            <Press autoFocus press={() => open('before', { k: 'fromwallet', id: first.id })}>
              Check it
            </Press>
            <button type="button" className="r-back" onClick={s.goOn}>
              Place it again anyway
            </button>
          </>
        ) : s.no && s.step ? (
          <Press autoFocus press={() => {}} step={s.step}>
            {null}
          </Press>
        ) : (
          <Hold off={!s.ready || s.state !== 'read'} unsent={s.state === 'read' ? unsent : undefined} go={s.go}>
            {s.state !== 'read' ? (s.asks ?? 'Check your wallet') : ask.side === 'buy' ? 'Hold to buy' : 'Hold to sell'}
          </Hold>
        )}
        {first ? null : (
          <button type="button" className="r-back" style={s.state === 'read' ? undefined : { visibility: 'hidden' }} onClick={back}>
            Change it
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- one order
export function GlassWalletOrder({ id }: { id: string }): JSX.Element {
  const x = useWalletOrder(id),
    a = useWalletAct();
  if (x === undefined) return <Say>Reading it.</Say>;
  const words = a.told(x),
    told = words ? <Say warn>{words}</Say> : null;
  if (!x)
    return (
      <div className="form fw-item">
        {told}
        <Say>{GONE_NOW}</Say>
        <Allows />
      </div>
    );
  const [state, tone] = stateOf(x),
    means = meansOf(x),
    more = raises(x);
  return (
    <div className="form fw-item">
      <header className="r-lead">
        <p className="r-title">
          <Face of={x.coin} />
          <b>{nameOf(x)}</b>
        </p>
        <strong className={`fw-state ${tone}`}>{state}</strong>
        {means ? <Say warn={tone === 'doubt'}>{means}</Say> : null}
      </header>
      <div className="tells">
        {orderFacts(x).map(([k, v]) => (
          <Tell key={k} name={k}>
            {v}
          </Tell>
        ))}
      </div>
      {x.each?.length ? (
        <Group name="Each time" className="fw-each">
          {x.each.map((e) => {
            const [words, how] = eachWords(e, x.side === 'buy' ? x.coin : 'USDC');
            return (
              <Tell key={e.at} name={fullDay(e.at)}>
                <span className={how}>{words}</span>
              </Tell>
            );
          })}
        </Group>
      ) : null}
      {told}
      {more ? (
        <>
          <Say>{more.says}</Say>
          <div className="fw-acts">
            <button type="button" disabled={!!a.busy} onClick={() => a.raise(x)}>
              {a.busy === 'raise' ? 'Check your wallet' : more.press}
            </button>
          </div>
        </>
      ) : null}
      <WalletAsking />
      {x.may.includes('go on') ? (
        <Hold off={!!a.busy} go={() => a.act(x, 'go on')}>
          {a.busy ? 'Check your wallet' : x.state === 'half way' ? 'Hold to continue' : 'Hold to retry'}
        </Hold>
      ) : null}
      <div className="fw-acts">
        {(['stop', 'rule out', 'drop'] as const)
          .filter((k) => x.may.includes(k))
          .map((k) => (
            <button key={k} type="button" disabled={!!a.busy || a.went(x)} onClick={() => a.act(x, k)}>
              {a.busy === k ? 'Check your wallet' : DOES[k]}
            </button>
          ))}
        {x.proof ? (
          <a href={x.proof} target="_blank" rel="noreferrer">
            View on the network
          </a>
        ) : null}
      </div>
      {a.went(x) ? <Say>{WENT}</Say> : costsOf(x) ? <Say>{costsOf(x)}</Say> : null}
      <Allows />
    </div>
  );
}
const Allows = (): JSX.Element => <Line to={{ k: 'fromwallet' }} face={<Sign of="wallet" />} name="Wallet permissions" />;

// ---------------------------------------------------------------- what the wallet has going
const Orders = ({ of }: { of: readonly WalletOrder[] }): JSX.Element => {
  const open = useOpen();
  return (
    <>
      {of.map((x) => (
        <button key={x.id} type="button" onClick={() => open(x.id, { k: 'fromwallet', id: x.id })}>
          <Face of={x.coin} />
          <span>
            <b>{nameOf(x)}</b>
            <small className={stateOf(x)[1]}>{underOf(x)}</small>
          </span>
          {x.got ? <em>{sum(x.got)}</em> : null}
        </button>
      ))}
    </>
  );
};
/** Beside a coin: the orders of it that the wallet still waits with. */
export function CoinWalletOrders({ coin }: { coin: string }): JSX.Element | null {
  const all = useWalletOrders().filter((x) => x.coin === coin && !isOver(x));
  return all.length ? (
    <Group name="From your wallet" className="fw-lines">
      <div className="fw-list">
        <Orders of={all} />
      </div>
    </Group>
  ) : null;
}
/** In the Money room, once there is something: the orders that still go, and the way to what the wallet allows. */
export function GlassFromWallet(): JSX.Element | null {
  const p = useWalletPlace(),
    open = useOpen();
  if (!p) return null;
  const going = p.items.filter((x) => !isOver(x)),
    held = p.permits?.length ?? 0;
  return (
    <Pane className="fw-between" label="From your wallet">
      <h2>From your wallet</h2>
      {p.has ? <p className="fw-holds">{p.has}</p> : null}
      <div className="fw-list">
        <Orders of={going} />
        <button type="button" onClick={() => open('allows', { k: 'fromwallet' })}>
          <Sign of="wallet" />
          <span>
            <b>Permissions</b>
            <small>
              {!p.permits ? 'Can’t be read right now' : held ? `${held === 1 ? 'One permission' : `${held} permissions`}` : 'Nothing'}
            </small>
          </span>
        </button>
      </div>
    </Pane>
  );
}
/** Everything of it on one page: the orders, the permissions and how they end, and money that was put aside. */
export function GlassWalletPlace(): JSX.Element {
  const p = useWalletPlace(),
    a = useWalletAct(),
    none = useNothingThere();
  if (!p) return <Say>{none}</Say>;
  const spare = p.permits?.some((x) => x.needed !== null && cmp(x.needed, x.most) < 0),
    others = cuts(p.permits ?? []),
    too = endsToo(p.aside, p.items);
  return (
    <div className="form fw-place">
      <header className="r-lead">
        <p className="r-title">
          <Sign of="wallet" />
          <b>From your wallet</b>
        </p>
        <Say>{p.has ?? WHY}</Say>
        {p.now?.notes?.map((words) => (
          <Say key={words} warn>
            {words}
          </Say>
        ))}
      </header>
      {p.items.length ? (
        <Group name="Orders">
          <div className="fw-list">
            <Orders of={p.items} />
          </div>
        </Group>
      ) : null}
      <Group name="Permissions">
        {p.permits?.length ? (
          <div className="fw-list">
            {p.permits.map((x) => {
              const [most, why] = allows(x);
              return (
                <div key={`${x.asset} ${x.for}`}>
                  <Face of={x.asset} />
                  <span>
                    <b>{x.asset === 'USDC' ? 'Dollars' : x.asset}</b>
                    <small>{why}</small>
                  </span>
                  <em>{most}</em>
                </div>
              );
            })}
          </div>
        ) : (
          <Say>{p.permits ? 'No permissions. Nothing can be taken from it.' : 'Can’t be read right now.'}</Say>
        )}
      </Group>
      {a.bad ? <Say warn>{a.bad}</Say> : null}
      {p.permits?.length ? (
        <>
          <div className="fw-acts">
            {spare ? (
              <button type="button" disabled={!!a.busy} onClick={() => a.allow('needed')}>
                {a.busy === 'needed' ? 'Check your wallet' : 'Revoke unused permissions'}
              </button>
            ) : null}
            <button type="button" disabled={!!a.busy} onClick={() => a.allow('nothing')}>
              {a.busy === 'nothing' ? 'Check your wallet' : 'Revoke all'}
            </button>
          </div>
          <Say>{TAKES_AWAY}</Say>
          {others.each.length ? (
            <>
              <Say>{others.says}</Say>
              <div className="fw-acts">
                {others.each.map(({ p: x, to, press }) => (
                  <button key={press} type="button" disabled={!!a.busy} onClick={() => a.cut(x, to)}>
                    {a.busy === `cut ${x.asset} ${x.for}` ? 'Check your wallet' : press}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </>
      ) : null}
      {p.aside.length ? (
        <Group name="Can be withdrawn to your wallet">
          <Say>{liesApart(p.aside)}</Say>
          {too ? (
            <div className="fw-ends">
              <Say warn>{too.words}</Say>
              <div className="fw-list">
                <Orders of={too.shown} />
              </div>
            </div>
          ) : null}
          <div className="fw-acts">
            <button type="button" disabled={!!a.busy} onClick={() => a.bringBack(p.aside)}>
              {a.busy === 'back' ? 'Check your wallet' : 'Withdraw to my wallet'}
            </button>
          </div>
        </Group>
      ) : null}
      <Group name="If INTAFACED shuts down">
        <Say>{GONE}</Say>
        <div className="fw-acts">
          <SaveWayHome />
        </div>
      </Group>
    </div>
  );
}
