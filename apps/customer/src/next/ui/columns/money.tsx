/** Money: everything together, one place, putting some in, taking some out, sending it, and where it is on its way. */
import { useContext, useState, useSyncExternalStore, type JSX } from 'react';
import { useLive } from '../../base/use-live.ts';
import type { Change, Dec, Range } from '../../plug.ts';
import type { Where } from '../../plug/money.ts';
import { ToReview } from './act.tsx';
import { Between, Moves } from './below.tsx';
import { PASTE, ends, looksUpNames, staysHome } from './can.ts';
import { MadeOf } from './home.tsx';
import { PLACE } from './mine.tsx';
import { sentTo } from './called.tsx';
import { Dollars } from './sure.tsx';
import { Why } from './state.tsx';
import { Worth } from './chart.tsx';
import { rangeOf, SPANS, YEAR, type Span } from '../sheet/moment.ts';
import { useMadeInADay } from '../glass/reach.ts';
import { At, Back, Stretch, Word, money, useAt, useHead, type Cell, type Times } from './times.tsx';
import {
  Chips,
  Face,
  Fact,
  Field,
  Go,
  Head,
  HouseIs,
  Left,
  Part,
  Rest,
  Row,
  Sign,
  Tabs,
  Words,
  cash,
  hour,
  many,
  pct,
  tone,
  typedNumber,
  useCol,
  useKnown,
  useOpen,
  usePlug,
  useStep,
  when,
  plain,
} from './kit.tsx';
import { dueWords, feeOf, hasLeft, outcomeOf, sumIn } from './outcome.ts';
import { baseOf, coinOf, known, type Page } from './trail.ts';
import { sign } from '../glass/signs.ts';

export const NAME: Record<Where, string> = { trading: 'Trading', wallet: 'Your wallet', spending: 'Spending' };
const SIGN: Record<Where, string> = { trading: 'chart', wallet: 'wallet', spending: 'card' };
const RANGES = [
  ['1D', 'Day'],
  ['1W', 'Week'],
  ['1M', 'Month'],
  ['3M', '3 months'],
  ['1Y', 'Year'],
] as const;

const ALL = [...SPANS, YEAR].map((s) => [s.id, s.word] as const);
/** A line of the reasons: until the moment the line stands at, or what would change. */
function Would({ of, was, children }: { of: (t: Times) => Cell; was: (c: Change) => Dec; children: JSX.Element }): JSX.Element {
  const s = useAt((t) => {
    if (t.at.is === 'if') return of(t).join('|');
    const c = t.until(),
      v = c && was(c);
    return !v ? null : was === START || was === END ? `${cash(v)}|sum` : `${cash(v, true)}|${tone(v)}`;
  });
  if (s === null) return children;
  const [text, c = ''] = s.split('|');
  return c === 'sum' ? <b>{text}</b> : <span className={c}>{text}</span>;
}
const START = (c: Change): Dec => c.from,
  END = (c: Change): Dec => c.to;
const ended = (t: Times, how: 'stop' | 'target'): Cell => {
  const all = (t.ahead?.ends ?? []).filter((e) => e.ends === how).map((e) => t.engine.now.markets.get(e.market)?.base ?? e.market);
  return all.length ? [all.length > 2 ? `${all.length} trades` : all.join(', ')] : ['none', 'old'];
};
export function Everything(): JSX.Element {
  const plug = usePlug(),
    col = useCol(),
    times = useContext(HouseIs).times!,
    span = useSyncExternalStore(times.line.watch, () => times.line.span),
    range = rangeOf(span),
    a = useKnown(plug.account),
    at = useHead(),
    c = useKnown(plug.change(range, 'everything')),
    places = useKnown(plug.money?.places),
    papers = useKnown(plug.money?.statements),
    gaps = useKnown(plug.money?.gaps);
  const tall = Math.min(13, Math.max(8, Math.floor(col.rows * 0.24))),
    tabs = (
      <>
        <Tabs<Span> of={ALL} on={span} set={(s) => times.line.reach(s)}>
          <Back />
        </Tabs>
        <Stretch high={tall * 25} />
      </>
    );
  // On the right of now the same lines say what would change, and why.
  const line = (
    name: string,
    was: (c: Change) => Dec,
    strong = false,
    would: [string, (t: Times) => Cell] = [name, () => ['']],
  ): JSX.Element => (
    <Fact
      name={<At of={(t) => [t.at.is === 'if' ? would[0] : was === END ? 'It was then' : name]}>{name}</At>}
      b={
        <Would of={would[1]} was={was}>
          {strong ? <b>{cash(was(c!))}</b> : <span className={tone(was(c!))}>{cash(was(c!), true)}</span>}
        </Would>
      }
    />
  );
  const why = c ? (
    <>
      <Part name={<Word now="Why it changed" then="Why it changed until then" would="What would change" />} b="in dollars" />
      {line('It was', START, true, ['You have now', (t) => money(t.engine.now.all)])}
      {Number(c.deposits) ? line('You added', (x) => x.deposits, false, ['Your dollars', () => ['stay', 'old']]) : null}
      {Number(c.withdrawals) ? line('You took out', (x) => x.withdrawals) : null}
      {line('Your coins', (x) => x.coins, false, ['Your coins', (t) => money(t.ahead && t.ahead.change - t.ahead.trades, true)])}
      {line('Your trades', (x) => x.trading, false, ['Your trades, stops inside', (t) => money(t.ahead && t.ahead.trades, true)])}
      {line('Funding', (x) => x.funding, false, ['Stops reached', (t) => ended(t, 'stop')])}
      {line('Fees', (x) => x.fees, false, ['Targets reached', (t) => ended(t, 'target')])}
      {line('It is', END, true, ['It would be', (t) => money(t.whole())])}
      {c.note ? <Words>{c.note}</Words> : null}
    </>
  ) : (
    <Part name="Why it changed" />
  );
  const where = (
    <>
      <Part name={<Word now="Where it is" then="Where it was" would="Where it would be" />} b="worth" />
      {places?.map((p) => (
        <Row
          key={p.where}
          id={`place:${p.where}`}
          to={{ k: 'place', where: p.where }}
          face={<Sign of={SIGN[p.where]} />}
          name={PLACE[p.where]}
          more={p.aside ? 'not counted' : p.where === 'wallet' ? '' : p.keptBy}
          b={p.read === 'unknown' ? 'Not read' : p.aside ? cash(p.value) : <At of={(t) => money(t.place(p.where))}>{cash(p.value)}</At>}
        />
      ))}
      {gaps
        ?.filter((g) => !g.aside)
        .map((g) => (
          <Words key={g.id} warn>
            {g.words}
          </Words>
        ))}
      <Row id="add" to={{ k: 'add' }} face={<Sign of="in" />} name="Add money" />
      <Row id="send" to={{ k: 'people' }} face={<Sign of="person" />} name="Send to somebody" />
    </>
  );
  const months = papers?.length ? (
    <>
      <Part name="Month by month" b="at the end" />
      {papers.slice(0, 8).map((s) => (
        <Fact key={s.id} name={s.name} b={cash(s.end)} />
      ))}
    </>
  ) : null;
  return (
    <>
      <Head
        face={<Sign of="wallet" />}
        name={at ? <span className="moment">{at.word}</span> : 'Everything'}
        sub={
          at
            ? at.past
              ? 'Everything you had then'
              : 'What you would have'
            : places?.some((p) => p.aside)
              ? 'The copied account alone'
              : 'All your places together'
        }
        figure={at ? at.figure : cash(a?.everything)}
        more={at ? <span className={at.tone}>{at.more}</span> : ''}
      />
      {col.span === 2 ? (
        <>
          {tabs}
          <div className="two">
            <div>
              {why}
              {months}
              <Rest least={5}>{() => <Moves />}</Rest>
            </div>
            <div>
              {where}
              <MadeOf />
            </div>
          </div>
        </>
      ) : (
        <div className="body">
          {tabs}
          {why}
          {where}
          <MadeOf />
          {months}
          <Rest least={5}>{() => <Moves />}</Rest>
        </div>
      )}
    </>
  );
}

export function PlaceIs({ where }: { where: Where }): JSX.Element {
  const plug = usePlug(),
    p = useKnown(plug.money?.places)?.find((x) => x.where === where),
    mine = (useKnown(plug.holdings) ?? []).filter((h) => h.where === where && !h.onItsWay),
    ways = useKnown(plug.money?.ways) ?? [],
    /** The span Home opens with: its prices are there already, and a month reads those of every coin first. */ [range, set] =
      useState<Range>('1W'),
    trades = where === 'trading',
    points = useKnown(trades ? plug.worth(range, 'place') : undefined),
    today = useMadeInADay(trades ? 'place' : null, p?.value),
    done = useKnown(plug.trades) ?? [],
    { rows } = useCol();
  if (!p)
    return (
      <>
        <Head face={<Sign of={SIGN[where]} />} name={NAME[where]} />
        <div className="empty">Reading…</div>
      </>
    );
  const others = (['trading', 'wallet', 'spending'] as const).filter((x) => x !== where);
  return (
    <>
      <Head
        face={<Sign of={SIGN[where]} />}
        name={PLACE[where]}
        sub={`Kept by: ${p.keptBy}`}
        figure={p.read === 'unknown' ? 'Not read' : cash(p.value)}
        more={
          today ? (
            <>
              <span className={tone(today)}>{cash(today, true)}</span> in 24h
            </>
          ) : (
            ''
          )
        }
      />
      <div className="body">
        {trades ? (
          <>
            <Tabs<Range> of={RANGES} on={range} set={set} />
            <Worth points={points} height={Math.min(14, Math.max(8, Math.floor(rows * 0.2))) * 25} days={range !== '1D'} />
          </>
        ) : null}
        <Fact name="Can leave now" b={p.read === 'unknown' ? '–' : cash(p.mayLeave)} />
        {p.stuck.map((s) => (
          <div key={s.why}>
            <Part name={s.words} b={cash(s.amount)} />
            {s.parts?.map((x) => (
              <Row
                key={x.id}
                id={`stuck:${x.id}`}
                to={x.free ? { k: 'sure', draft: x.free.draft } : null}
                name={x.words}
                more={x.free?.words.toLowerCase()}
                b={cash(x.amount)}
              />
            ))}
          </div>
        ))}
        <Part name="Do" />
        {where === 'wallet' ? <Row id="add" to={{ k: 'add' }} face={<Sign of="in" />} name="Add money from outside" /> : null}
        {others
          .filter((o) => ways.some((w) => w.from === where && w.to === o))
          .map((o) => (
            <Row
              key={o}
              id={`to:${o}`}
              to={{ k: 'shift', from: where, to: o }}
              face={<Sign of="between" />}
              name={`Move to ${o === 'wallet' ? 'your wallet' : o}`}
            />
          ))}
        {ways.some((w) => w.from === where && w.to === 'somebody') ? (
          <Row id="send" to={{ k: 'people' }} face={<Sign of="person" />} name="Send to somebody" />
        ) : null}
        <Part name="What lies here" a="amount" b="worth" c="24h" />
        {mine
          .sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0))
          .map((h) => (
            <Row
              key={h.asset}
              id={`have:${h.asset}`}
              to={h.asset === 'USDC' ? null : { k: 'coin', id: h.asset }}
              face={<Face of={h.asset} />}
              name={h.asset === 'USDC' ? 'Dollars' : (h.name ?? h.asset)}
              a={h.asset === 'USDC' ? '' : many(h.amount)}
              b={cash(h.value)}
              c={h.asset === 'USDC' ? '' : <span className={tone(h.change24h, 4)}>{pct(h.change24h)}</span>}
            />
          ))}
        {!mine.length ? (
          <p className="empty">{p.read === 'unknown' ? 'What lies here can’t be read right now.' : 'Nothing lies here yet.'}</p>
        ) : null}
        {p.address ? (
          <>
            <Part name="Its address" />
            <p className="address">{p.address}</p>
          </>
        ) : null}
        <Rest least={5}>
          {(left) =>
            trades && done.length ? (
              <>
                <Part name="Closed trades" b="brought" c="on" />
                {done.slice(0, left - 1).map((t) => {
                  const b = baseOf(plug, t.market);
                  return (
                    <Row
                      key={t.id}
                      id={`closed:${t.id}`}
                      to={coinOf(plug, t.market)}
                      face={<Face of={b} share={t.market.includes(':')} />}
                      name={b}
                      more={`${t.side}${t.ended === 'by hand' || t.ended === 'unknown' ? '' : t.ended === 'stop' ? ', by its stop' : t.ended === 'target' ? ', at its target' : ', liquidated'}`}
                      b={<span className={tone(t.result)}>{cash(t.result, true)}</span>}
                      c={when(t.closedAt)}
                    />
                  );
                })}
              </>
            ) : (
              <Moves />
            )
          }
        </Rest>
      </div>
    </>
  );
}

export const NO_WAY_IN = 'No way to add money from outside is open for you right now.';
export function Add(): JSX.Element {
  const plug = usePlug(),
    ways = (useKnown(plug.money?.ways) ?? []).filter((w) => w.from === 'outside' && w.network),
    own = (useKnown(plug.money?.ways) ?? []).find((w) => w.from === 'wallet' && w.to === 'trading'),
    [said, tell] = useState('');
  return (
    <>
      <Head face={<Sign of="in" />} name="Add money" sub={ways.length ? 'From outside, or from your own wallet' : 'From your own wallet'} />
      <div className="body">
        {ways.length ? null : <Why what="The ways to add money" of={[plug.money?.ways]} none={NO_WAY_IN} />}
        {ways.map((w) => (
          <div key={w.id}>
            <Part name={`Send ${w.asset} on ${w.network} to`} />
            <p className="address">{w.address}</p>
            <Go
              kind="quiet"
              hint="⌘C"
              press={() => {
                void navigator.clipboard?.writeText(w.address ?? '').then(
                  () => tell('Copied.'),
                  () => tell('Your browser didn’t allow it. Mark the address and copy it.'),
                );
              }}
            >
              {said || 'Copy the address'}
            </Go>
            {w.dangers.map((d) => (
              <Words key={d} warn>
                {d}
              </Words>
            ))}
            <Fact name="Fee">{w.feeWords}</Fact>
            {w.takes ? <Fact name="Takes about">{w.takes} seconds</Fact> : null}
          </div>
        ))}
        <Part name="You have it already" />
        <Row
          id="wallet"
          to={{ k: 'shift', from: 'wallet', to: 'trading' }}
          face={<Sign of="between" />}
          name="From your wallet to trading"
          b={own?.most ? cash(own.most) : ''}
        />
        {plug.mode === 'practice' && plug.money?.pretend ? (
          <Row id="play" press={() => void plug.money!.pretend!('deposit')} face={<Sign of="go" />} name="Let some dollars arrive" />
        ) : null}
        <Moves />
      </div>
    </>
  );
}
/** Why there is nothing to send. A wallet that couldn’t be read is never called empty. */
function NothingToSend(): JSX.Element {
  const money = usePlug().money,
    unread = useKnown(money?.gaps)?.find((g) => g.id.startsWith('wallet-')),
    trading = useKnown(money?.ways)?.find((w) => w.from === 'trading' && w.to === 'somebody');
  if (trading) return <Words>{trading.off?.words ?? `You can send up to ${cash(trading.most)} from your trading account.`}</Words>;
  return unread ? (
    <Words warn>{`${unread.words}. What lies there can’t be sent until it answers.`}</Words>
  ) : (
    <Why what="What you can send" of={[money?.ways, money?.gaps]} none="There is nothing in your wallet to send yet." />
  );
}
export function People({ asset }: { asset?: string }): JSX.Element {
  const what = asset ? { asset } : {};
  const plug = usePlug(),
    open = useOpen(),
    people = useKnown(plug.money?.people) ?? [],
    coins = (useKnown(plug.money?.ways) ?? []).filter((w) => w.to === 'somebody' && w.from === 'wallet' && Number(w.most) > 0),
    [to, set] = useState(''),
    name = !looksUpNames(plug) && !!to.trim() && !/^0(x|$)/i.test(to.trim()),
    stays = staysHome(plug),
    ok = to.trim().length > 10 && !name;
  return (
    <>
      <Head face={<Sign of="person" />} name={asset ? `Send ${asset}` : 'Send money'} sub="To somebody you know, or to an address" />
      <div className="body">
        {people.length ? <Part name="People" c="last" /> : null}
        {people.map((p) => (
          <Row
            key={p.id}
            id={p.id}
            to={{ k: 'send', to: p.address, name: p.name, ...what }}
            face={<Sign of="person" />}
            name={p.name ?? ends(p.address)}
            more={sentTo(p)}
            c={p.lastSent ? when(p.lastSent) : ''}
          />
        ))}
        <Part name="Somebody new" />
        <Field
          label="To"
          wide
          value={to}
          set={set}
          placeholder="0x…"
          go={() => {
            if (ok) open('new', { k: 'send', to: to.trim(), name: null, ...what }, true);
          }}
        />
        {name ? <Words warn>{PASTE}</Words> : null}
        <Go
          kind="quiet"
          press={() => {
            if (ok) open('new', { k: 'send', to: to.trim(), name: null, ...what }, true);
          }}
          off={!ok}
        >
          Go on
        </Go>
        {coins.length ? <Part name="You can send" a="" b="at most" /> : <NothingToSend />}
        {coins.map((w) => (
          <Row
            key={w.id}
            id={`can:${w.id}`}
            face={<Face of={w.asset} />}
            name={w.asset === 'USDC' ? 'Dollars' : w.asset}
            b={!w.most ? '–' : w.asset === 'USDC' ? cash(w.most) : many(w.most)}
          />
        ))}
        {stays ? <Words>{stays}</Words> : null}
      </div>
    </>
  );
}
export function Send({
  to,
  name,
  asset: first,
  amount,
}: {
  to: string;
  name: string | null;
  asset?: string;
  amount?: string;
}): JSX.Element {
  const step = useStep('wallet');
  const plug = usePlug(),
    money = plug.money!,
    open = useOpen(),
    ways = (useKnown(money.ways) ?? []).filter((w) => w.to === 'somebody' && Number(w.most) > 0),
    [text, set] = useState(amount ?? ''),
    [note, write] = useState('');
  useLive(plug.holdings);
  const [asset, pick] = useState(first ?? 'USDC'),
    froms = ways
      .filter((w) => w.asset === asset)
      .map((w) => w.from as Where)
      .sort((a) => (a === 'wallet' ? -1 : 1)),
    [from, take] = useState<Where>('wallet'),
    at = froms.includes(from) ? from : (froms[0] ?? 'wallet'),
    way = ways.find((w) => w.asset === asset && w.from === at);
  const n = typedNumber(text),
    draft = n ? { do: 'send' as const, asset, amount: n, from: at, to, ...(note.trim() ? { note: note.trim() } : {}) } : null,
    v = draft ? money.preview(draft) : null,
    bad = v?.problems.find((p) => p.weight === 'stops') ?? v?.problems[0],
    ready = !!draft && bad?.weight !== 'stops',
    go = (): void => {
      if (draft && ready) open('go', { k: 'suremoney', draft }, true);
    },
    usd = asset === 'USDC';
  const coins = [...new Set(ways.map((w) => w.asset))];
  return (
    <>
      <Head face={<Sign of="person" />} name={`Send to ${name ?? 'this address'}`} sub={`${to.slice(0, 10)}…${to.slice(-6)}`} />
      <div className="body">
        {froms.length > 1 ? (
          <Tabs<Where> of={froms.map((f) => [f, `From ${f === 'wallet' ? 'your wallet' : f}`] as const)} on={at} set={take} />
        ) : null}
        <Field
          main
          label="Amount"
          value={text}
          set={set}
          unit={usd ? '$' : asset}
          onUnit={coins.length > 1 ? () => pick(coins[(coins.indexOf(asset) + 1) % coins.length]!) : undefined}
          go={go}
          placeholder="0"
          wrong={bad?.weight === 'stops' ? bad.words : null}
        />
        <Chips
          on={text}
          of={
            usd
              ? [
                  ['$20', '20'],
                  ['$50', '50'],
                  ['$100', '100'],
                  ['$200', '200'],
                  ['$500', '500'],
                ]
              : [['All', way?.most ?? '0']]
          }
          set={set}
        />
        <Field label="For" wide value={note} set={write} placeholder="Dinner on Friday" go={go} />
        <div style={{ height: 7 }} />
        {bad ? <Words warn>{plain(bad.words)}</Words> : null}
        <Dollars form draft={draft ?? { do: 'send', asset, amount: '0', from: at, to }} v={v?.way ? v : null} />
        {way?.dangers.map((d) => (
          <Words key={d}>{d}</Words>
        ))}
        <ToReview
          go={go}
          off={!ready}
          step={step}
          page={draft ? { k: 'suremoney', draft } : null}
          say={n ? `${text}|${asset}|${at}|${note}` : ''}
        />
        <Between to={to} name={name} />
      </div>
    </>
  );
}
export function Shift({ from: a, to: z }: { from: Where; to: Where }): JSX.Element {
  const step = useStep('wallet');
  const plug = usePlug(),
    money = plug.money!,
    open = useOpen(),
    ways = useKnown(money.ways) ?? [],
    [turn, set2] = useState(false),
    from = turn ? z : a,
    to = turn ? a : z,
    way = ways.find((w) => w.from === from && w.to === to),
    [text, set] = useState('');
  useLive(plug.account);
  const n = typedNumber(text),
    draft = n ? { do: 'move' as const, asset: 'USDC', amount: n, from, to } : null,
    v = draft ? money.preview(draft) : null,
    bad = v?.problems.find((p) => p.weight === 'stops') ?? v?.problems[0],
    ready = !!draft && bad?.weight !== 'stops',
    go = (): void => {
      if (draft && ready) open('go', { k: 'suremoney', draft }, true);
    };
  return (
    <>
      <Head
        face={<Sign of="between" />}
        name={to === 'wallet' ? 'Withdraw to your wallet' : `Move to ${NAME[to].toLowerCase()}`}
        sub={`From ${NAME[from].toLowerCase()}`}
        figure={way?.most ? cash(way.most) : null}
        more={way?.most ? 'available' : ''}
      />
      <div className="body">
        <Field
          main
          label="Amount"
          value={text}
          set={set}
          unit="$"
          go={go}
          placeholder="0"
          wrong={bad?.weight === 'stops' ? bad.words : null}
        />
        <Chips
          on={text}
          of={[
            ['$100', '100'],
            ['$500', '500'],
            ['$1,000', '1000'],
            ['All', way?.most ?? '0'],
          ]}
          set={set}
        />
        {bad ? <Words warn>{plain(bad.words)}</Words> : null}
        {way?.off ? <Words warn>{way.off.words}</Words> : null}
        <Dollars form draft={draft ?? { do: 'move', asset: 'USDC', amount: '0', from, to }} v={v?.way ? v : null} />
        <ToReview go={go} off={!ready} step={step} page={draft ? { k: 'suremoney', draft } : null} say={n ? `${text}|${from}` : ''} />
        <Row
          id="turn"
          press={() => set2(!turn)}
          face={<Sign of="between" />}
          name={`The other way: ${NAME[to].toLowerCase()} to ${NAME[from].toLowerCase()}`}
        />
        <Moves />
      </div>
    </>
  );
}

export function MoveIs({ id }: { id: string }): JSX.Element {
  const plug = usePlug(),
    money = plug.money!,
    m = (useKnown(money.moves) ?? []).find((x) => x.id === id),
    [code, type] = useState(''),
    [bad, say] = useState<string | null>(null),
    [busy, work] = useState(false);
  if (!m)
    return (
      <>
        <Head face={<Sign of="between" />} name="This move" />
        <div className="empty">Reading…</div>
      </>
    );
  const reply = async (x: Parameters<typeof money.reply>[1]): Promise<void> => {
    if (busy) return;
    work(true);
    say(null);
    const r = await money.reply(id, x).catch(() => ({ refused: 'x', words: 'No answer. Look again in a moment.' }));
    work(false);
    if ('refused' in r) say(r.words);
    else {
      type('');
      if (typeof x === 'object' && 'code' in x) void sign(money, id);
    }
  };
  const sum = (x: Dec | null): string => (x === null ? 'Not known' : sumIn(m.asset, x)),
    need = m.endedAt ? null : m.needs,
    o = outcomeOf(m);
  return (
    <>
      <Head
        face={<Sign of={m.kind === 'send' ? 'person' : m.kind === 'deposit' ? 'in' : 'between'} />}
        name={o.lead}
        sub={o.under}
        figure={o.figure}
        more={when(m.startedAt)}
      />
      <div className="body">
        {m.state === 'arrived' ? null : <p className="lead">{m.state === 'moving' ? dueWords(m) : m.now.words}</p>}
        {m.problem ? <Words warn>{m.problem}</Words> : null}
        {need?.what === 'code' ? (
          <>
            <Words>{need.words}</Words>
            <Field
              main
              label="Code"
              value={code}
              set={type}
              placeholder="123456"
              go={() => void reply({ code: code.trim() })}
              wrong={bad}
            />
            {bad ? <Words warn>{bad}</Words> : plug.mode === 'practice' ? <Words>Any six digits work here.</Words> : null}
            <Go off={!/^\d{6}$/.test(code.trim()) || busy} press={() => void reply({ code: code.trim() })}>
              Confirm the code
            </Go>
          </>
        ) : null}
        {need?.what === 'signature' ? (
          <>
            <Words>{need.words}</Words>
            {bad ? <Words warn>{bad}</Words> : null}
            <Go off={busy} press={() => void reply({ signature: 'yes' })}>
              Sign it
            </Go>
          </>
        ) : null}
        {need?.what === 'go on' ? (
          <>
            <Words>{need.words}</Words>
            <Go off={busy} press={() => void reply('go on')}>
              Go on
            </Go>
          </>
        ) : null}
        <Part name="Step by step" c="at" />
        {m.steps.map((s, i) => (
          <Fact
            key={i}
            name={
              <span
                className={s.state === 'now' ? 'warn' : s.state === 'failed' ? 'down' : ''}
                style={s.state === 'done' ? { color: 'var(--text)' } : undefined}
              >
                {s.words}
              </span>
            }
            c={
              s.state === 'now' ? (
                m.expected && !need ? (
                  <Left to={m.expected} />
                ) : (
                  <span className="warn">now</span>
                )
              ) : s.at ? (
                hour(s.at)
              ) : (
                ''
              )
            }
          />
        ))}
        <Part name="The sum" />
        {m.from.where === 'outside' ? null : (
          <>
            <Fact name={hasLeft(m) ? 'Left' : 'Leaves'}>{sum(m.amount)}</Fact>
            <Fact name="Fee">{feeOf(m)}</Fact>
          </>
        )}
        <Fact name={m.state === 'arrived' ? 'Arrived' : 'Arrives'}>{sum(m.arrives)}</Fact>
        {m.canStop && !m.endedAt ? (
          <Row id="stop" press={() => void reply('stop')} face={<Sign of="shut" />} name="Call it back" more="nothing has left yet" />
        ) : null}
        {m.proof ? <Fact name={m.proof.words} /> : null}
        <Moves name="All your moves" />
      </div>
    </>
  );
}
export const page = (p: Page): Page => p;
void known;
