/** Selling a coin that lies in the wallet: how much, one look, one press, and what came of it. The dollars land in the wallet. */
import { timeWords } from './locale.ts';
import { useRef, useState, type JSX } from 'react';
import { div, mul } from '../../base/dec.ts';
import { useLive } from '../../base/use-live.ts';
import type { SaleAsk, SaleReviewed } from '../../plug/money.ts';
import type { Dec, Refused } from '../../plug.ts';
import { ToReview } from './act.tsx';
import { MadeOf } from './home.tsx';
import {
  Chips,
  Face,
  Fact,
  Field,
  Go,
  Head,
  Moved,
  Part,
  Price,
  Row,
  Sign,
  Tabs,
  Words,
  cash,
  good,
  many,
  priced,
  useAsset,
  useCol,
  useKnown,
  useMarket,
  useOpen,
  usePlug,
} from './kit.tsx';
import { useReview } from './sure.tsx';

/** "$500" and "0.5 btc" say themselves what they count; a bare number counts what stands beside it. */
export function SellForm({
  id,
  amount,
  other,
}: {
  id: string;
  amount?: string;
  /** Some of it lies in trading as well. */ other?: () => void;
}): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    open = useOpen(),
    m = useMarket(a?.main),
    beside = useCol().next?.k === 'suresell',
    [text, set] = useState(amount ?? ''),
    [usd, count] = useState(false),
    sym = a?.symbol ?? id;
  useLive(plug.holdings);
  const said = /^\s*(\$)?\s*([\d.,]*)\s*(\$|usdc|usd|dollars?|[a-z]+)?\s*$/i.exec(text),
    word = said?.[3]?.toLowerCase(),
    dollars = said?.[1] || (word && /^(\$|usdc?|dollars?)$/.test(word)) ? true : word === sym.toLowerCase() ? false : usd,
    n = good((said?.[2] ?? '').replace(/,/g, ''));
  const price = plug.money!.sale!.look({ asset: sym, amount: 'all' }).price,
    ask: SaleAsk | null = !n
      ? null
      : dollars
        ? price
          ? { asset: sym, amount: div(n, price, 'floor').replace(/(\.\d{8})\d+$/, '$1') }
          : null
        : { asset: sym, amount: n };
  const s = plug.money!.sale!.look(ask ?? { asset: sym, amount: 'all' }),
    wrong = ask ? s.problem : null,
    ready = !!ask && !wrong,
    go = (): void => {
      if (ask && ready) open('go', { k: 'suresell', ask }, true);
    };
  return (
    <>
      <Head
        face={<Face of={sym} />}
        name={`Sell ${a?.name ?? sym}`}
        sub="The dollars land in your wallet"
        figure={
          a ? (
            <>
              <span>$</span>
              <Price live id={a.main} />
            </>
          ) : (
            ''
          )
        }
        more={
          a ? (
            <>
              <Moved live id={a.main} /> today
            </>
          ) : (
            ''
          )
        }
      />
      <div className="body">
        {other ? (
          <Tabs<'wallet' | 'trading'>
            of={[
              ['wallet', 'From your wallet'],
              ['trading', 'From trading'],
            ]}
            on="wallet"
            set={(x) => {
              if (x === 'trading') other();
            }}
          />
        ) : null}
        <Field
          main
          label="You sell"
          value={text}
          set={set}
          unit={word || said?.[1] ? '' : dollars ? '$' : sym}
          onUnit={word || said?.[1] ? undefined : () => count(!usd)}
          go={go}
          placeholder="0"
          wrong={wrong}
        />
        <Chips
          on={text}
          of={(
            [
              ['Quarter', '0.25'],
              ['Half', '0.5'],
              ['All', '1'],
            ] as const
          ).map(([w, k]) => [w, mul(s.have, k, 'floor').replace(/(\.\d{8})\d+$/, '$1')])}
          set={(v) => {
            count(false);
            set(v);
          }}
        />
        {wrong ? <Words warn>{wrong}</Words> : null}
        <Fact name="You have">
          {many(s.have)} {sym}
        </Fact>
        {beside ? null : ask && s.gets ? (
          <>
            <Fact name="Worth now">{cash(s.value)}</Fact>
            <Fact name="Fee">{cash(s.fee)}</Fact>
            <Fact name="You get about">
              <b>{cash(s.gets)}</b>
            </Fact>
          </>
        ) : null}
        <ToReview go={go} off={!ready} page={ask ? { k: 'suresell', ask } : null} say={n ? `${text}|${dollars}` : ''} />
        {m && s.left && ask ? <Fact name="You keep">{Number(s.left) ? `${many(s.left)} ${sym}` : 'nothing of it'}</Fact> : null}
        <MadeOf mine={sym} still />
      </div>
    </>
  );
}

export function SureSell({ ask }: { ask: SaleAsk }): JSX.Element {
  const plug = usePlug(),
    sale = plug.money!.sale!,
    open = useOpen(),
    a = useAsset(ask.asset),
    m = useMarket(a?.main),
    [state, turn] = useState<'read' | 'sending' | 'sent'>('read'),
    [bad, fail] = useState<string | null>(null),
    once = useRef<string | null>(null);
  const { r, no, awake, again } = useReview<SaleAsk, SaleReviewed>(
      ask,
      (d) => sale.review(d) as Promise<SaleReviewed | Refused>,
      state !== 'read',
    ),
    s = r?.sale,
    name = a?.name ?? ask.asset;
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
        open(
          'done',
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
          true,
        );
      },
      () => {
        turn('sent');
        fail('No answer yet. It may be sold, so it isn’t sent again. Look under Activity.');
      },
    );
  };
  return (
    <>
      <Head face={<Face of={ask.asset} />} name={`Sell ${name}`} sub={state === 'sent' ? 'Sold' : 'Look once, press once'} />
      <div className="body">
        {no || bad ? <Words warn>{bad ?? no}</Words> : null}
        {no ? null : <p className="lead">{r?.words ?? 'Reading the price…'}</p>}
        {r?.changed?.map((x) => (
          <Words key={x} warn>
            {x}
          </Words>
        ))}
        <Go press={go} off={!r || !awake || state !== 'read'}>
          {state === 'sending' ? 'Selling…' : state === 'sent' ? 'Sold' : `Sell ${s?.amount ? many(s.amount, 8) : ''} ${ask.asset}`}
        </Go>
        {s ? (
          <>
            <Part name="What it does" />
            <Fact name="Leaves your wallet">
              {many(s.amount!, 8)} {ask.asset}
            </Fact>
            <Fact name="Price you get">{priced(m, s.price)}</Fact>
            <Fact name="Worth">{cash(s.value)}</Fact>
            <Fact name="Fee">{cash(s.fee)}</Fact>
            <Fact name="You get">
              <b>{cash(s.gets)}</b>
            </Fact>
            <Fact name="Dollars in your wallet">
              {cash(s.dollars?.before)} → <b>{cash(s.dollars?.after)}</b>
            </Fact>
            <Fact name="You keep">{Number(s.left) ? `${many(s.left!)} ${ask.asset}` : 'nothing of it'}</Fact>
            <Words>If the price falls by more than 0.5% before you press, nothing is sold.</Words>
          </>
        ) : null}
      </div>
    </>
  );
}

export function Sold(x: { asset: string; amount: Dec; price: Dec; gets: Dec; fee: Dec; left: Dec; dollars: Dec; at: number }): JSX.Element {
  const a = useAsset(x.asset),
    m = useMarket(a?.main),
    plug = usePlug();
  useKnown(plug.holdings);
  return (
    <>
      <Head
        face={<Sign of="check" />}
        name={`${a?.name ?? x.asset} sold`}
        sub={timeWords(x.at, { hour: '2-digit', minute: '2-digit' })}
        figure={cash(x.gets)}
        more="in your wallet"
      />
      <div className="body">
        <p className="lead">
          {many(x.amount, 8)} {x.asset} at {priced(m, x.price)}. The dollars are in your wallet.
        </p>
        <Fact name="You got">
          <b>{cash(x.gets)}</b>
        </Fact>
        <Fact name="Fee inside it">{cash(x.fee)}</Fact>
        <Fact name="Dollars in your wallet">{cash(x.dollars)}</Fact>
        <Fact name="You keep">{Number(x.left) ? `${many(x.left)} ${x.asset}` : 'nothing of it'}</Fact>
        <Part name="From here" />
        <Row id="wallet" to={{ k: 'place', where: 'wallet' }} face={<Sign of="wallet" />} name="Look at your wallet" />
        {a ? <Row id="coin" to={{ k: 'coin', id: a.id }} face={<Face of={x.asset} />} name={`Look at ${a.name ?? x.asset}`} /> : null}
        <Row id="activity" to={{ k: 'activity' }} face={<Sign of="clock" />} name="See it under Activity" />
        <MadeOf mine={x.asset} still />
      </div>
    </>
  );
}
