/** The forms: buy, sell, long, short, a stop, a target, an alert. Every key is answered at once, and Enter opens the review beside. */
import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { stillGoes } from '../../base/fired.ts';
import { cmp, div, isDec, mul, toStep } from '../../base/dec.ts';
import { percent, stopAway, stopsAway } from '../../base/offer.ts';
import { atStop, atTarget, sinceAt, STOP_SAYS } from '../../base/exits.ts';
import { AHEAD_SAYS, endAhead } from '../../base/held.ts';
import { NOT_YET } from '../../base/still.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Draft, MarketId, Preview, Problem } from '../../plug.ts';
import { buysWith } from './can.ts';
import { Prices, useSpan, type Mark, type Span } from './chart.tsx';
import { Bells } from './below.tsx';
import { Moves, Yours, spans, tallOf, useMarks } from './coin.tsx';
import {
  Chips,
  Face,
  Fact,
  Field,
  Go,
  Head,
  Moved,
  Price,
  Tabs,
  Words,
  amountSaid,
  cash,
  good,
  many,
  pct,
  priced,
  stepOf,
  tone,
  typedNumber,
  useAsset,
  useCol,
  useKnown,
  useMarket,
  useOpen,
  usePlug,
  type Step,
} from './kit.tsx';
import { SellForm } from './sell.tsx';
import { known, type Page } from './trail.ts';
import { useKept } from './kept.ts';
import { withoutStop } from './no-stop.ts';
import { Why } from './state.tsx';

const worst = (all: readonly Problem[] | undefined): Problem | undefined => all?.find((p) => p.weight === 'stops') ?? all?.[0];
/** While the review stands beside, its figures are the only ones: the form's own guess steps back, so that one thing never shows two amounts. */
const useBeside = (): boolean => useCol().next?.k === 'sure';
const Trouble = ({ of }: { of: Problem | undefined }): JSX.Element | null => (of ? <Words warn>{of.words}</Words> : null);

/**
 * The way to the review. A review opens only when the person asks for it: Enter, → or a press. What he changes afterwards takes the review away,
 * so that never an older figure stands beside the one he typed. `say` is what the person chose: prices that move by themselves don't take it away.
 */
export function ToReview({
  go,
  say,
  off,
  words = 'Review',
  step,
}: {
  go(): void;
  page: Page | null;
  say: string;
  off: boolean;
  words?: string;
  step?: Step | undefined;
}): JSX.Element {
  const open = useOpen(),
    next = useCol().next,
    beside = next?.k === 'sure' || next?.k === 'suremoney' || next?.k === 'suresell',
    now = useRef({ open, beside }),
    before = useRef(say);
  now.current = { open, beside };
  useEffect(() => {
    if (say === before.current) return;
    before.current = say;
    if (now.current.beside) now.current.open('go', null);
  }, [say]);
  return (
    <Go press={go} off={off} step={step} kind={beside && !off ? 'quiet' : ''}>
      {beside && !off ? 'To the review' : words}
    </Go>
  );
}

/** A coin that lies in the wallet is sold there. Only one that was bought in trading is sold in trading. */
export function Swap(p: { id: string; way: 'buy' | 'sell'; amount?: string; at?: Dec }): JSX.Element {
  const plug = usePlug(),
    sym = useAsset(p.id)?.symbol,
    mine = (useKnown(plug.holdings) ?? []).filter((h) => h.asset === sym && cmp(h.amount, '0') > 0),
    wallet = mine.some((h) => h.where === 'wallet'),
    here = mine.some((h) => h.where === 'trading'),
    [from, take] = useState<'wallet' | 'trading'>('wallet'),
    was = useRef(wallet);
  if (wallet) was.current = true;
  // What was sold to the last piece keeps its form until the person goes on: the page never turns into another one under the receipt.
  return p.way === 'sell' && plug.money?.sale && was.current && from === 'wallet' ? (
    <SellForm id={p.id} {...(p.amount ? { amount: p.amount } : {})} {...(here ? { other: () => take('trading') } : {})} />
  ) : (
    <Exchange {...p} />
  );
}
function Exchange({ id, way, amount, at: first }: { id: string; way: 'buy' | 'sell'; amount?: string; at?: Dec }): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    open = useOpen(),
    m = useMarket(a?.own),
    account = useKnown(plug.account),
    here = (useKnown(plug.holdings) ?? []).find((h) => h.asset === a?.symbol && h.where === 'trading')?.amount ?? '0';
  const [text, set] = useState(amount ?? ''),
    [coins, count] = useState(way === 'sell'),
    [at, wait] = useState(first ?? ''),
    [kind, turn] = useState<'now' | 'at'>(first ? 'at' : 'now');
  useLive(a?.own ? plug.quote(a.own) : NOT_YET);
  useLive(a?.own ? plug.book(a.own) : NOT_YET);
  const name = a?.name ?? id,
    buys = way === 'buy';
  // "0.01 btc" and "$500" say themselves what they count.
  const said = amountSaid(text, a?.symbol),
    word = said.in,
    inCoins = word ? word === 'coins' : coins,
    n = said.n;
  const ask =
    a && n
      ? {
          from: buys ? 'USDC' : a.symbol,
          to: buys ? a.symbol : 'USDC',
          ...(kind === 'at' && good(at) ? { at: at.trim() } : {}),
          ...(inCoins === buys ? { get: n } : { give: n }),
        }
      : null;
  const s = ask && plug.daily ? plug.daily.swap(ask as never) : null,
    trouble = worst(s?.problems),
    ready = !!s?.draft && !(kind === 'at' && !good(at));
  const go = (): void => {
    if (s?.draft && ready) open('go', { k: 'sure', draft: s.draft }, true);
  };
  // One result: the other side of what he typed. Price, fee and the rest stand in the review, read once.
  const beside = useBeside(),
    typedGives = !!ask && 'give' in ask,
    other = typedGives ? s?.gets : s?.gives,
    sum = (x: { asset: string; amount: Dec }): string => (x.asset === 'USDC' ? cash(x.amount) : `${many(x.amount, 8)} ${x.asset}`);
  return (
    <>
      <Head
        face={<Face of={a?.symbol ?? id} />}
        name={`${buys ? 'Buy' : 'Sell'} ${name}`}
        sub={buys ? 'It is yours, and it stays in trading' : 'You get dollars in trading'}
        figure={
          a?.own ? (
            <>
              <span>$</span>
              <Price live id={a.own} />
            </>
          ) : (
            ''
          )
        }
        more="price to own it"
      />
      <div className="body">
        <Tabs<'now' | 'at'>
          of={[
            ['now', 'Now'],
            ['at', 'At a price'],
          ]}
          on={kind}
          set={turn}
        >
          {buys ? `You can use ${cash(buysWith(account))}` : `You have ${many(here)} ${a?.symbol ?? ''}`}
        </Tabs>
        {kind === 'at' ? (
          <Field
            label={buys ? 'Buy at or below' : 'Sell at or above'}
            value={at}
            set={wait}
            unit="$"
            go={go}
            placeholder={m ? priced(m, known(plug.quote(m.id).read())?.mark) : ''}
          />
        ) : null}
        <Field
          main
          label={buys ? (inCoins ? 'You get' : 'You pay') : inCoins ? 'You sell' : 'You get'}
          value={text}
          set={set}
          unit={word ? '' : inCoins ? a?.symbol : '$'}
          onUnit={word ? undefined : () => count(!coins)}
          go={go}
          placeholder="0"
          wrong={trouble?.weight === 'stops' ? trouble.words : null}
        />
        {buys ? (
          <Chips
            on={text}
            of={
              inCoins
                ? [
                    ['0.001', '0.001'],
                    ['0.01', '0.01'],
                    ['0.1', '0.1'],
                    ['1', '1'],
                  ]
                : [
                    ['$25', '25'],
                    ['$100', '100'],
                    ['$500', '500'],
                    ['$1,000', '1000'],
                    ['$5,000', '5000'],
                  ]
            }
            set={set}
          />
        ) : (
          <Chips
            on={text}
            of={(
              [
                ['Quarter', '0.25'],
                ['Half', '0.5'],
                ['All', '1'],
              ] as const
            ).map(([w, k]) => [w, mul(here, k, 'floor')])}
            set={(v) => {
              count(true);
              set(v);
            }}
          />
        )}
        {trouble ? <Trouble of={trouble} /> : null}
        {beside ? null : other ? (
          <Fact name={typedGives ? 'You get about' : buys ? 'You pay about' : 'You sell about'}>
            <b>{sum(other)}</b>
          </Fact>
        ) : (
          <Words>
            {buys
              ? `Type how much, in dollars or in ${a?.symbol ?? 'coins'}: “200” or “0.01 ${(a?.symbol ?? 'btc').toLowerCase()}”.`
              : `Type how much ${a?.symbol ?? ''} you want to sell.`}
          </Words>
        )}
        <ToReview
          go={go}
          off={!ready}
          step={stepOf(trouble)}
          page={s?.draft ? { k: 'sure', draft: s.draft } : null}
          say={n ? `${text}|${coins}|${kind}|${at}` : ''}
        />
        {a ? <Moves a={a} /> : null}
      </div>
    </>
  );
}

export function Trade({ id, market, side }: { id: string; market: MarketId; side: 'long' | 'short' }): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    m = useMarket(market),
    open = useOpen(),
    account = useKnown(plug.account),
    mark = known(useLive(plug.quote(market)))?.mark;
  const beside = useBeside(),
    most = m?.maxLeverage || 1,
    [text, set] = useState(''),
    [lever, pull] = useState(String(Math.min(5, most))),
    [stop, put] = useState(''),
    [target, aim] = useState(''),
    up = side === 'long';
  const at = (share: number): Dec =>
      mark && m ? toStep(mul(mark, String(1 + (up ? -share : share)), 'half-up'), m.priceStep(mark), 'half-up') : '',
    weighs = { value: good(text), equity: account?.equity },
    offer = useKept([text, up, m?.id, !!mark, !!account], () => (mark && m ? at(Number(stopAway('0.03', weighs))) : null)),
    typedStop = typedNumber(stop),
    typedTarget = typedNumber(target),
    unread = stop !== 'none' && typedStop === null ? 'stop' : typedTarget === null ? 'target' : null,
    stopAt = stop === 'none' ? 'none' : typedStop === undefined ? offer : typedStop;
  const draft: Draft | null =
    good(text) && stopAt && !unread
      ? {
          do: 'open',
          market,
          side,
          size: { in: 'quote', amount: text.trim() },
          kind: 'market',
          leverage: lever,
          stop: stopAt,
          target: typedTarget ?? 'none',
        }
      : null;
  const v: Preview | null = draft ? plug.preview(draft) : null,
    trouble = worst(v?.problems),
    ready = !!draft && trouble?.weight !== 'stops',
    go = (): void => {
      if (draft && ready) open('go', { k: 'sure', draft }, true);
    };
  return (
    <>
      <Head
        face={<Face of={a?.symbol ?? id} share={a?.group === 'stock'} />}
        name={`${up ? 'Long' : 'Short'} ${a?.name ?? id}`}
        sub={up ? 'You earn when it rises' : 'You earn when it falls'}
        figure={<Price live id={market} />}
        more={
          <>
            <Moved live id={market} /> in 24h
          </>
        }
      />
      <div className="body">
        <Field
          main
          label="Worth"
          value={text}
          set={set}
          unit="$"
          go={go}
          placeholder="0"
          wrong={trouble?.field === 'size' && trouble.weight === 'stops' ? trouble.words : null}
        />
        <Chips
          on={text}
          of={[
            ['$100', '100'],
            ['$500', '500'],
            ['$1,000', '1000'],
            ['$5,000', '5000'],
          ]}
          set={set}
        />
        <Tabs
          of={[1, 2, 5, 10, 20, 40].filter((x) => x <= most).map((x) => [String(x), `${x}×`] as const)}
          on={lever}
          set={pull}
        >{`You can use ${cash(account?.free)}`}</Tabs>
        <Field label="Stop" value={stop === 'none' ? 'none' : stop || (stopAt ?? '')} set={put} unit="$" go={go} />
        <Chips
          of={[...stopsAway(weighs, 4).map((x) => [percent(x), at(Number(x))] as const), ['No stop', 'none']]}
          near
          on={stopAt ?? ''}
          set={put}
        />
        <Field label="Target" value={target} set={aim} unit="$" go={go} placeholder="none" />
        <div style={{ height: 7 }} />
        {unread ? <Words warn>{`This ${unread} can’t be read as a price.`}</Words> : null}
        <Trouble of={trouble} />
        {beside ? null : v?.size ? (
          <Fact name="If the stop fires">
            {atStop(v) ? (
              <b className={tone(atStop(v))}>{cash(atStop(v), true)}</b>
            ) : (
              <span className="warn">no stop, all of it can go</span>
            )}
          </Fact>
        ) : (
          <Words>Type the size of the trade in dollars. A stop is set already; change it as you like.</Words>
        )}
        <ToReview
          go={go}
          off={!ready}
          step={stepOf(trouble)}
          page={draft ? { k: 'sure', draft } : null}
          say={good(text) ? `${text}|${lever}|${stop}|${target}` : ''}
        />
        {a ? <Moves a={a} /> : null}
      </div>
    </>
  );
}

/** Where a stop or a target goes: on the chart, by hand or by a distance. */
export function Exit({ id, market, what, at }: { id: string; market: MarketId; what: 'stop' | 'target'; at?: Dec }): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    m = useMarket(market),
    open = useOpen(),
    col = useCol(),
    p = (useKnown(plug.positions) ?? []).find((x) => x.market === market),
    account = useKnown(plug.account),
    mark = known(useLive(plug.quote(market)))?.mark,
    all = useMarks(a),
    [span, setSpan] = useSpan('1W');
  const stops = what === 'stop',
    now = stops ? p?.stop?.trigger : p?.target?.trigger,
    up = p?.side !== 'short',
    down = stops === up;
  const by = (share: number): Dec =>
      mark && m ? toStep(mul(mark, String(1 + (down ? -share : share)), 'half-up'), m.priceStep(mark), 'half-up') : '',
    weighs = { value: p?.value, equity: account?.equity, room: p?.room },
    offer = useKept([stops, m?.id, !!mark, !!p, !!account], () => (mark && m ? by(stops ? Number(stopAway('0.05', weighs)) : 0.1) : ''));
  const first = at ?? now ?? offer,
    [text, set] = useState<string | null>(null),
    value = text ?? first,
    price = good(value);
  const draft: Draft | null = price ? { do: 'protect', market, stop: stops ? price : 'keep', target: stops ? 'keep' : price } : null,
    v = draft && p ? plug.preview(draft) : null,
    trouble = worst(v?.problems),
    changed = !!price && (!now || cmp(price, now) !== 0),
    ready = !!draft && changed && trouble?.weight !== 'stops';
  const go = (): void => {
    if (draft && ready) open('go', { k: 'sure', draft }, true);
  };
  const marks = useMemo<readonly Mark[]>(
    () => [
      ...all.filter((x) => !(x.kind === what)),
      ...(price
        ? [
            {
              price,
              word: changed ? (now ? `New ${what}` : stops ? 'Stop here' : 'Target here') : stops ? 'Stop' : 'Target',
              kind: 'new' as const,
            },
          ]
        : []),
    ],
    [all, price, changed, what, now, stops],
  );
  const share = price && mark && isDec(mark) ? div(price, mark, 'half-up') : null,
    far = share ? String(Number(share) - 1) : null,
    brings = stops ? atStop(v) : atTarget(v),
    ahead = endAhead({ coin: false }, what, v),
    since = sinceAt(v, what),
    usual = useKnown(plug.daily?.board)?.rows[id]?.usual,
    dangers = useKnown(plug.dangers);
  const tall = tallOf(col.rows, col.span);
  const top = (
    <>
      <Tabs<Span> of={spans} on={span} set={setSpan}>
        {price ? `Drag the white line, or type a price` : ''}
      </Tabs>
      <Prices market={market} m={m} span={span} marks={marks} height={tall * 25} drag={(x) => set(x)} />
    </>
  );
  if (!p)
    return (
      <>
        <Head face={<Face of={a?.symbol ?? id} />} name={a?.name ?? id} sub={known(plug.positions.read()) ? 'This trade is closed' : ''} />
        <Why what="Your trades" of={[plug.positions]} none="There is no open trade here any more." />
      </>
    );
  const form = (
    <>
      <Field
        main
        label={stops ? (up ? 'Sell if it falls to' : 'Buy back if it rises to') : up ? 'Sell when it reaches' : 'Buy back when it reaches'}
        value={value}
        set={set}
        unit="$"
        go={go}
        wrong={trouble?.weight === 'stops' ? trouble.words : null}
      />
      <Chips
        near
        on={value}
        of={(stops ? stopsAway(weighs) : [0.05, 0.1, 0.15, 0.25, 0.5]).map((x) => [percent(x), by(Number(x))] as const)}
        set={set}
      />
      {trouble ? <Trouble of={trouble} /> : null}
      {col.next?.k === 'sure' ? null : (
        <Fact name={ahead ? AHEAD_SAYS[what] : stops ? 'If it fires, this trade makes' : 'If it gets there, you make'}>
          {brings ? <b className={tone(brings)}>{cash(brings, true)}</b> : '–'}
        </Fact>
      )}
      {since && col.next?.k !== 'sure' ? (
        <Fact name={STOP_SAYS.since}>
          <b className={tone(since)}>{cash(since, true)}</b>
        </Fact>
      ) : null}
      <Fact name="From the price of now">{far ? pct(far, 1) : '–'}</Fact>
      {usual ? <Fact name="It moves in a usual day">±{pct(usual, 1, false)}</Fact> : null}
      {now && changed ? <Fact name={stops ? 'Your stop until now' : 'Your target until now'}>{priced(m, now)}</Fact> : null}
      {stops && !p.stop ? (
        <Words>
          {p.fired
            ? `Its stop fired, and ${stillGoes({ side: p.side, fired: p.fired }, a?.symbol ?? id, (x) => many(x, 8))}. A new stop is for what is left by then.`
            : p.guardsRead === 'known'
              ? `${withoutStop(dangers, { market, value: p.value, coin: false })} A stop stays at the exchange, also when this page is closed.`
              : 'Its stop can’t be read right now, so it may have one already.'}
        </Words>
      ) : null}
      <ToReview
        go={go}
        off={!ready}
        step={stepOf(trouble)}
        page={draft ? { k: 'sure', draft } : null}
        say={value}
        words={changed ? 'Review' : `Your ${what} stands here`}
      />
    </>
  );
  const left = col.rows - tall - 1,
    facts = a ? <Yours a={a} rows={left} /> : null,
    past = a ? <Moves a={a} /> : null;
  const title = stops
    ? p.stop
      ? 'Move the stop'
      : p.fired
        ? `${a?.symbol ?? id}: its stop fired`
        : p.guardsRead === 'known'
          ? `${a?.symbol ?? id} has no stop`
          : `The stop of ${a?.symbol ?? id}`
    : p.target
      ? 'Move the target'
      : 'Set a target';
  return (
    <>
      <Head
        face={<Face of={a?.symbol ?? id} share={a?.group === 'stock'} />}
        name={title}
        sub={`${a?.name ?? id} ${p.side} ${p.leverage}×`}
        figure={<Price live id={market} />}
        more={
          <>
            <Moved live id={market} /> in 24h
          </>
        }
      />
      {col.span === 2 ? (
        <>
          {top}
          <div className="two">
            <div>
              {form}
              {past}
            </div>
            <div>{facts}</div>
          </div>
        </>
      ) : (
        <div className="body">
          {top}
          {form}
          {facts}
          {past}
        </div>
      )}
    </>
  );
}

export function Alarm({ id, market, at }: { id: string; market: MarketId; at?: Dec }): JSX.Element {
  const plug = usePlug(),
    a = useAsset(id),
    m = useMarket(market),
    all = useMarks(a),
    col = useCol(),
    mark = known(useLive(plug.quote(market)))?.mark,
    [span, setSpan] = useSpan('1W'),
    [text, set] = useState<string | null>(at ?? null),
    [note, write] = useState(''),
    [said, tell] = useState<{ words: string; good: boolean } | null>(null);
  const by = (x: number): Dec => (mark && m ? toStep(mul(mark, String(1 + x), 'half-up'), m.priceStep(mark), 'half-up') : ''),
    offer = useRef(''),
    value = text ?? (offer.current ||= by(0.05)),
    price = good(value),
    look = price ? plug.daily?.alerts.look({ market, price, note: note || null }) : null,
    past = price ? plug.daily?.alerts.would?.({ market, price }) : null;
  const marks = useMemo<readonly Mark[]>(
      () => [...all, ...(price ? [{ price, word: 'Tell me', kind: 'new' as const }] : [])],
      [all, price],
    ),
    stands = !!said?.good;
  const go = async (): Promise<void> => {
    if (!price || look?.problem || !plug.daily) return;
    const r = await plug.daily.alerts.make({ market, price, note: note.trim() || null });
    tell(
      'refused' in r
        ? { words: r.words, good: false }
        : {
            words: `Set. You hear from us when ${a?.name ?? id} ${r.way === 'up' ? 'rises' : 'falls'} to ${priced(m, r.price)}.`,
            good: true,
          },
    );
  };
  const watched = useKnown(plug.daily?.alerts)?.watched;
  return (
    <>
      <Head
        face={<Face of={a?.symbol ?? id} share={a?.group === 'stock'} />}
        name="Tell me at a price"
        sub={a?.name ?? id}
        figure={<Price live id={market} />}
        more={
          <>
            <Moved live id={market} /> in 24h
          </>
        }
      />
      <div className="body">
        <Tabs<Span> of={spans} on={span} set={setSpan}>
          Drag the white line
        </Tabs>
        <Prices
          market={market}
          m={m}
          span={span}
          marks={stands ? all : marks}
          height={Math.min(14, Math.max(8, Math.floor(col.rows * 0.26))) * 25}
          drag={(x) => {
            set(x);
            tell(null);
          }}
        />
        <Field
          main
          label="When it reaches"
          value={value}
          set={(v) => {
            set(v);
            tell(null);
          }}
          unit="$"
          go={() => void go()}
          wrong={stands ? null : look?.problem}
        />
        <Chips
          near
          on={value}
          of={[-0.1, -0.05, -0.02, 0.02, 0.05, 0.1].map((x) => [`${x < 0 ? '−' : '+'}${Math.abs(x * 100)}%`, by(x)] as const)}
          set={(v) => {
            set(v);
            tell(null);
          }}
        />
        <Field label="Your own words" value={note} set={write} wide placeholder="Take half off here" go={() => void go()} />
        <div style={{ height: 7 }} />
        {look?.problem && !said ? (
          <Words warn>{look.problem}</Words>
        ) : look?.away && !said ? (
          <Fact name="The price has to go">{pct(look.away, 1, false)}</Fact>
        ) : null}
        {past && !said ? (
          <Fact name={`Would have rung in ${past.days} days`}>{past.at.length === 1 ? 'once' : `${past.at.length} times`}</Fact>
        ) : null}
        {said ? <Words warn={!said.good}>{said.words}</Words> : null}
        {watched === 'while open' ? <Words>In practice we watch only while this page is open.</Words> : null}
        <Go press={() => void go()} off={!price || !!look?.problem || !!said?.good}>
          {said?.good ? 'It is set' : 'Set it'}
        </Go>
        <Bells />
      </div>
    </>
  );
}
