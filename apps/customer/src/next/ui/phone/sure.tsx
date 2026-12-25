/** The review on the phone. What stands here is fixed by the engine; the thumb holds the button until it fills, and it is sent once. */
import { Fragment, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { did, undoAfter, undoOf } from '../../base/command/did.ts';
import { STOP_SAYS, aheadAt, endsAt, exitsOf, sinceAt, stopOf, targetOf } from '../../base/exits.ts';
import { missingSays } from '../../base/aside.ts';
import { cmp, neg } from '../../base/dec.ts';
import { renew } from '../../base/use-hold.ts';
import { Hold } from '../glass/hold.tsx';
import type { Dec, Draft, MarketId, Reviewed } from '../../plug.ts';
import type { MoneyDraft, MoneyReviewed, SaleAsk, SaleReviewed } from '../../plug/money.ts';
import { Face, Sign, cash, many, plain, priced, tone, useAsset, useMarket, usePlug, useStep, type Step } from '../columns/kit.tsx';
import { tellPressed } from '../columns/landed.ts';
import { leave } from '../columns/left.ts';
import { personAt } from '../columns/called.tsx';
import { marginRows } from '../columns/margin.ts';
import { topUpRows, topUpTitle } from '../columns/top-up.ts';
import { isOut } from '../columns/can.ts';
import { useMust } from '../columns/must.ts';
import { GOING, arrives, closesWhat, guarded, leaving, priceIs, useCuts, type Going } from '../columns/sure.tsx';
import { baseOf, known } from '../columns/trail.ts';
import { keepTyped } from '../columns/typed.ts';
import { sign } from '../glass/signs.ts';
import { lies } from '../glass/sums.tsx';
import { feeAhead } from '../columns/outcome.ts';
import { costs, exact, gets, makes, afterwards } from './cents.ts';
import { afterLift, useOpens } from './opens.ts';
import { askReview, useOn, useStill, useWaits } from '../columns/kept.ts';
import { useMeant } from '../columns/meant.ts';

/** `spot`: it is bought or sold to own, never a long or a short. */
const TITLE = (d: Draft, b: string, spot: boolean, name: (market: MarketId) => string): string => {
  switch (d.do) {
    case 'open':
      return `${spot ? (d.side === 'long' ? 'Buy' : 'Sell') : d.side === 'long' ? 'Long' : 'Short'} ${b}`;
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
  checking: 'Checking the price and your account once more',
  sending: 'On its way, no second press needed',
  sent: 'Sent',
} as const;
export function PhoneSure({ draft, at, said }: { draft: Draft; at: number; said?: string | undefined }): JSX.Element {
  const plug = usePlug(),
    first = useStep('wallet'),
    open = useOpens(),
    market = 'market' in draft && draft.market ? draft.market : null,
    m = useMarket(market),
    b = market ? baseOf(plug, market) : '',
    buys = m?.kind === 'spot' && draft.do === 'open' && draft.side === 'long';
  const [r, set] = useState<Reviewed | null>(null),
    [no, refuse] = useState<string | null>(null),
    [allow, asks] = useState<Step>(),
    step = allow ?? first,
    [awake, wake] = useState(false),
    [turn, again] = useState(0),
    [state, put] = useState<Going>('read'),
    sent = useRef<string | null>(null),
    waits = useWaits(!r && !no);
  const key = JSON.stringify(draft);
  useOn([key, turn, state], () => {
    if (state !== 'read') return;
    return askReview(
      () => plug.review(draft),
      0,
      {
        got(x) {
          refuse(null);
          asks(undefined);
          set(x);
        },
        not(words, next) {
          refuse(words);
          asks(next);
          set(null);
        },
        again: () => again((n) => n + 1),
      },
      r?.until,
    );
  });
  // A review can't be confirmed in its first moment, and is read again when its time is over.
  useEffect(() => {
    wake(false);
    if (!r) return;
    const t = setTimeout(() => wake(true), 450),
      end = renew(r.until, () => again((n) => n + 1));
    return () => {
      clearTimeout(t);
      end();
    };
  }, [r]);
  useEffect(() => {
    if (!market) return;
    const off = [plug.book(market).watch(() => {}), plug.quote(market).watch(() => {})];
    return () => off.forEach((f) => f());
  }, [plug, market]);
  const go = (): void => {
    if (!r || !awake || state !== 'read' || sent.current === r.id) return;
    sent.current = r.id;
    put('checking');
    tellPressed(r.draft);
    navigator.vibrate?.(12);
    const undo = undoOf(plug, r.draft),
      since = Date.now();
    plug
      .send(
        r,
        leaving(() => put('sending')),
      )
      .then(
        (out) => {
          if (out.result === 'accepted') {
            keepTyped(plug, said, out);
            did(plug, { words: title, ...undoAfter(plug, r.draft, out, undo) });
            if (market && r.draft.do === 'close') leave({ kind: 'weekend', market });
          }
          put('sent');
          tellPressed(null);
          afterLift(() => open({ k: 'done', draft: r.draft, out, words: r.words, since }, at));
        },
        () => {
          put('sent');
          tellPressed(null);
          afterLift(() =>
            open(
              {
                k: 'done',
                draft: r.draft,
                out: { result: 'unanswered', words: 'No answer yet. It may have gone out, so it isn’t sent again. Look at your orders.' },
                words: r.words,
                since,
              },
              at,
            ),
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
    cuts = useCuts(draft, v),
    title = cuts ?? TITLE(draft, b, m?.kind === 'spot', (one) => baseOf(plug, one)),
    red = draft.do === 'cancel' || draft.do === 'close all' || draft.do === 'close' || (draft.do === 'protect' && draft.stop === 'none');
  const fact = (name: string, value: JSX.Element | string | null): JSX.Element | null =>
    value === null ? null : (
      <div className="fct">
        <span>{name}</span>
        <b>{value}</b>
      </div>
    );
  return (
    <div className="sure">
      <div className="s-head">
        {b ? <Face of={b} share={m?.group === 'stock'} /> : <Sign of="check" />}
        <span>
          <b>{title}</b>
          <small>{state === 'read' ? 'Look once, then hold to send' : SAYS[state]}</small>
        </span>
      </div>
      {no ? <p className="lead warn">{plain(no)}</p> : <p className="lead">{r ? plain(r.words) : waits}</p>}
      {r?.changed?.map((x) => (
        <p key={x} className="note warn">
          {x}
        </p>
      ))}
      {v?.removes?.length ? <p className="note warn">{`This takes your ${v.removes.join(' and your ')} away.`}</p> : null}
      {v?.problems.map((p) => (
        <p key={p.words} className="note warn">
          {plain(p.words)}
        </p>
      ))}
      {v ? (
        <div className="facts">
          {v.size && draft.do !== 'cancel' && (draft.do !== 'protect' || m?.kind === 'spot')
            ? fact(draft.do === 'protect' ? 'It sells' : 'Size', `${many(v.size, 8)} ${b}`)
            : null}
          {v.value && draft.do !== 'protect' && draft.do !== 'cancel' ? fact('Worth', buys ? costs(v.value) : cash(v.value)) : null}
          {v.price && draft.do !== 'protect' && draft.do !== 'change order' ? fact(priceIs(draft, v), priced(m, v.price)) : null}
          {v.worst && draft.do !== 'protect' ? fact('Never worse than', priced(m, v.worst)) : null}
          {v.earns ? fact('It brings', <span className={tone(v.earns.amount)}>{makes(v.earns.amount)}</span>) : null}
          {v.fee ? fact('Fee', costs(v.fee)) : null}
          {v.arrives ? fact('You get', arrives(v.arrives)) : null}
          {stop.at
            ? fact(
                far ? STOP_SAYS.ahead('stop', priced(m, stop.at)) : STOP_SAYS.at(priced(m, stop.at)),
                <span className={tone(stop.makes)}>{makes(stop.makes)}</span>,
              )
            : exitsOf(v) && draft.do !== 'cancel' && m?.kind !== 'spot'
              ? fact('Stop', <span className="warn">none, all of it can go</span>)
              : null}
          {past.stop ? fact(STOP_SAYS.since, <span className={tone(past.stop)}>{makes(past.stop)}</span>) : null}
          {stop.near ? fact(STOP_SAYS.opened(priced(m, v.price)), <span className={tone(stop.near)}>{makes(stop.near)}</span>) : null}
          {stop.reach
            ? fact(
                STOP_SAYS.reach(stop.reach, priced(m, stop.reach.price)),
                <span className={tone(stop.reach.makes)}>{makes(stop.reach.makes)}</span>,
              )
            : null}
          {stop.whole ? fact('The whole trade at its stops', <span className={tone(stop.whole)}>{makes(stop.whole)}</span>) : null}
          {target.at
            ? fact(
                near ? STOP_SAYS.ahead('target', priced(m, target.at)) : `Target at ${priced(m, target.at)}`,
                <span className={tone(target.makes)}>{makes(target.makes)}</span>,
              )
            : null}
          {past.target ? fact(STOP_SAYS.since, <span className={tone(past.target)}>{makes(past.target)}</span>) : null}
          {tops ? (
            tops.map(([name, value]) => <Fragment key={name}>{fact(name, value)}</Fragment>)
          ) : own ? (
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
              {ends ? fact('Liquidation', ends) : null}
              <div className="fct head">
                <span>Your money</span>
                <small>now</small>
                <small>after</small>
              </div>
              {(
                [
                  ['Trading account', v.before.equity, v.after.equity],
                  ['Free to use', v.before.free, v.after.free],
                  ['Set aside', v.before.marginUsed, v.after.marginUsed],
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
      <div className="hold-box nodrag">
        {no && step ? (
          <StepBar step={step} />
        ) : (
          <Hold thumb off={!r || !awake || state !== 'read'} red={red} go={go}>
            {state === 'read' ? `Hold to ${title.charAt(0).toLowerCase()}${title.slice(1)}` : GOING[state]}
          </Hold>
        )}
      </div>
    </div>
  );
}
function BeforeAfter({ name, a, z }: { name: string; a: Dec | null; z: Dec | null }): JSX.Element {
  return (
    <div className="fct two">
      <span>{name}</span>
      <small>{cash(a)}</small>
      <b className={a === z || (a !== null && z !== null && cmp(a, z) === 0) ? 'same' : ''}>{afterwards(a, z)}</b>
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
export function PhoneSureMoney({ draft, at }: { draft: MoneyDraft; at: number }): JSX.Element {
  const plug = usePlug(),
    step = useStep('wallet'),
    money = plug.money!,
    open = useOpens(),
    [r, set] = useState<MoneyReviewed | null>(null),
    [no, refuse] = useState<string | null>(null),
    [awake, wake] = useState(false),
    [turn, again] = useState(0);
  const [state, put] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    once = useRef(false),
    key = JSON.stringify(draft);
  useOn([key, turn, state], () => {
    if (state !== 'read') return;
    return askReview(
      () => money.review(draft),
      0,
      {
        got(x) {
          refuse(null);
          set(x);
        },
        not(words) {
          refuse(words);
          set(null);
        },
        again: () => again((n) => n + 1),
      },
      r?.until,
    );
  });
  useEffect(() => {
    wake(false);
    if (!r) return;
    const t = setTimeout(() => wake(true), 450),
      end = renew(r.until, () => again((n) => n + 1));
    return () => {
      clearTimeout(t);
      end();
    };
  }, [r]);
  const v = r?.preview,
    must = useMust(draft, r),
    ready = awake && must.all;
  const who = draft.do === 'send' ? personAt(known(money.people.read()), draft.to) : null,
    title =
      draft.do === 'send'
        ? `Send to ${who?.name ?? 'this address'}`
        : draft.to === 'wallet'
          ? 'Withdraw to your wallet'
          : draft.to === 'trading'
            ? 'Move to trading'
            : 'Move to spending';
  const usd = draft.asset === 'USDC',
    sum = (x: Dec | null | undefined): string => (x === null || x === undefined ? '–' : usd ? cash(x) : `${many(x, 8)} ${draft.asset}`),
    typed = (x: Dec | null | undefined): string => (usd && x && draft.amount !== 'all' ? exact(x) : sum(x)),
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
        void sign(money, o.move).finally(() => afterLift(() => open({ k: 'move', id: o.move }, at)));
      },
      () => {
        put('sent');
        fail('No answer yet. It may have gone out, so it isn’t sent again. Look under Activity.');
      },
    );
  };
  const fact = (name: string, value: string | JSX.Element): JSX.Element => (
    <div className="fct">
      <span>{name}</span>
      <b>{value}</b>
    </div>
  );
  return (
    <div className="sure">
      <div className="s-head">
        <Sign of={draft.do === 'send' ? 'person' : 'between'} />
        <span>
          <b>{title}</b>
          <small>
            {state === 'sent' ? 'Sent' : state === 'sending' ? 'On its way, no second press needed' : 'Look once, then hold to send'}
          </small>
        </span>
      </div>
      {no || bad ? (
        <p className="lead warn">{bad ?? no}</p>
      ) : (
        <p className="lead">{r ? named(plain(r.words), draft.do === 'send' ? draft.to : '') : 'Reading the rules…'}</p>
      )}
      {r?.changed?.map((x) => (
        <p key={x} className="note warn">
          {x}
        </p>
      ))}
      {v?.problems.map((p) => (
        <p key={p.words} className="note warn">
          {plain(p.words)}
        </p>
      ))}
      {v ? (
        <div className="facts">
          {fact('Leaves', typed(v.amount))}
          {fact('Fee', feeAhead(v))}
          {fact('Arrives', <b>{typed(v.arrives)}</b>)}
          {v.takes ? fact('Takes about', v.takes < 90 ? `${v.takes} seconds` : `${Math.round(v.takes / 60)} minutes`) : null}
          {pairs.map((x) =>
            x ? (
              <div key={x.name} className="fct">
                <span>{x.name}</span>
                <b>
                  {sum(x.before)} → {sum(x.after)}
                </b>
              </div>
            ) : null,
          )}
          {v.risk?.after && m ? fact(`${m.base} liquidation moves to`, `${priced(m, v.risk.before)} → ${priced(m, v.risk.after)}`) : null}
          {draft.do === 'send' && v.way?.network ? fact('It goes as', `${v.way.asset} on ${v.way.network}`) : null}
        </div>
      ) : null}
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
              {x.words}
            </label>
          ))}
        </div>
      ) : null}
      <div className="hold-box nodrag">
        {r && state === 'read' && must.missing ? <p className="s-waits">{must.missing}</p> : null}
        {step && !r ? (
          <StepBar step={step} />
        ) : (
          <Hold thumb off={!r || !ready || state !== 'read'} red={draft.do === 'send'} go={go}>
            {state === 'sending'
              ? 'Sending…'
              : state === 'sent'
                ? 'Sent'
                : draft.do === 'send'
                  ? `Hold to send ${typed(v?.amount)}`
                  : `Hold to ${isOut(draft) ? 'withdraw' : 'move'} ${typed(v?.amount)}`}
          </Hold>
        )}
      </div>
      {r?.steps.length ? (
        <div className="s-then">
          <p className="f-part">What happens then</p>
          <ol>
            {r.steps.map((x) => (
              <li key={x}>{plain(x)}</li>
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
export function PhoneSureSell({ ask, at }: { ask: SaleAsk; at: number }): JSX.Element {
  const plug = usePlug(),
    sale = plug.money!.sale!,
    open = useOpens(),
    a = useAsset(ask.asset),
    m = useMarket(a?.main),
    name = a?.name ?? ask.asset;
  const [r, set] = useState<SaleReviewed | null>(null),
    [no, refuse] = useState<string | null>(null),
    [awake, wake] = useState(false),
    [turn, again] = useState(0),
    [state, put] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    once = useRef<string | null>(null),
    key = JSON.stringify(ask);
  useOn([key, turn, state], () => {
    if (state !== 'read') return;
    return askReview(
      () => sale.review(ask),
      0,
      {
        got(x) {
          refuse(null);
          set(x);
        },
        not(words) {
          refuse(words);
          set(null);
        },
        again: () => again((n) => n + 1),
      },
      r?.until,
    );
  });
  useEffect(() => {
    wake(false);
    if (!r) return;
    const t = setTimeout(() => wake(true), 450),
      end = renew(r.until, () => again((n) => n + 1));
    return () => {
      clearTimeout(t);
      end();
    };
  }, [r]);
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
        const x = o.sale;
        afterLift(() =>
          open(
            {
              k: 'sold',
              asset: x.asset,
              amount: x.amount!,
              price: x.price!,
              gets: x.gets!,
              fee: x.fee!,
              left: x.left!,
              dollars: x.dollars!.after,
              at: o.at,
            },
            at,
          ),
        );
      },
      () => {
        put('sent');
        fail('No answer yet. It may be sold, so it isn’t sent again. Look under Activity.');
      },
    );
  };
  const s = r?.sale,
    fact = (n: string, value: JSX.Element | string): JSX.Element => (
      <div className="fct">
        <span>{n}</span>
        <b>{value}</b>
      </div>
    );
  const two = (n: string, x: string, z: string): JSX.Element => (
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
      {no ? <p className="lead warn">{plain(no)}</p> : bad ? null : <p className="lead">{r ? plain(r.words) : 'Reading the price…'}</p>}
      {r?.changed?.map((x) => (
        <p key={x} className="note warn">
          {x}
        </p>
      ))}
      {s?.amount ? (
        <div className="facts">
          {fact('Leaves your wallet', `${many(s.amount, 8)} ${ask.asset}`)}
          {fact('Price you get', priced(m, s.price))}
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
        <Hold thumb off={!r || !awake || state !== 'read'} go={go}>
          {state === 'sending' ? 'Selling…' : state === 'sent' ? 'Sold' : `Hold to sell ${s?.amount ? many(s.amount, 8) : ''} ${ask.asset}`}
        </Hold>
      </div>
    </div>
  );
}
