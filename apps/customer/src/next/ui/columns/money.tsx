/** Money: everything together, one place, people, and where a move is on its way. */
import { SplitIt, splitOf } from '../rooms/split-it.tsx';
import { TestMoney } from '../rooms/test-money.tsx';
import { everywhere } from './locale.ts';
import { useContext, useState, useSyncExternalStore, type JSX } from 'react';
import { canGo } from '../../base/can-go.ts';
import { cmp } from '../../base/dec.ts';
import { missingOf } from '../../base/elsewhere.ts';
import { useFrozen } from '../../base/frozen.ts';
import { AlonePages } from './alone-pages.tsx';
import { linesElsewhere, useElsewhere } from './beside.tsx';
import type { Change, Dec, Live, Range } from '../../plug.ts';
import type { Also } from '../../plug/also.ts';
import { usePart } from '../../base/use-live.ts';
import type { Where } from '../../plug/money.ts';
import { gapLine, inCents } from '../../base/total.ts';
import { handleIn, putAs } from '../pay/elsewhere.ts';
import { usePay, useTellsRoom } from '../pay/here.ts';
import { FROZEN } from '../pay/words.ts';
import { Moves } from './below.tsx';
import { PASTE, ends, feeCoinWords, isFeeCoin, looksUpNames, staysHome } from './can-pay.ts';
import { MadeOf } from './home-rows.tsx';
import { PLACE } from './mine.tsx';
import { sentTo } from './called.tsx';
import { Why } from './state.tsx';
import { useMove } from './state-move.tsx';
import { Worth } from './chart.tsx';
import { rangeOf, SPANS, YEAR, type Span } from '../sheet/moment.ts';
import { useMadeInADay } from '../glass/reach.ts';
import { heldAt, heldShort, notSaid, useByName, useLeaves } from './leaves.ts';
import { BecauseOf } from './because.tsx';
import { Stretch } from './stretch.tsx';
import { At, Back, Word, money, useAt, useHead, type Cell, type Times } from './times.tsx';
import { Face, HouseIs, Left, Sign, hour, useKnown, useOpen, usePlug, when, useSomeRead } from './kit.tsx';
import { Fact, Field, Go, Head, Part, Rest, Row, Tabs, Words, useCol } from './pieces.tsx';
import { cash, many, pct, tone } from './figure.ts';
import { gets } from './cents.ts';
import { dueWords, moveAmounts, outcomeOf, sumIn } from './outcome.ts';
import { moveSays, proofSays, stepSays, useBroughtIn } from '../pay/brought.ts';
import { useAsking, WalletAsking } from '../pay/wallet-asks.tsx';
import { baseOf, coinOf, known, placePage } from './trail.ts';
import { sign } from '../glass/signs.ts';

export const NAME: Record<Where, string> = {
  trading: 'Trading',
  wallet: 'Your wallet',
  spending: 'Spending',
  savings: 'Savings',
  protected: 'Protected money',
  ideas: 'Ideas and copies',
  orders: 'Wallet for orders',
};
const SIGN: Record<Where, string> = {
  trading: 'chart',
  wallet: 'wallet',
  spending: 'card',
  savings: 'grows',
  protected: 'shield',
  ideas: 'find',
  orders: 'clock',
};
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
const NO_IDEAS: Live<Also> = { read: () => ({ is: 'loading' }), watch: () => () => undefined };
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
    gaps = useKnown(missingOf(plug)),
    elsewhere = useElsewhere(plug),
    hasIdeas = known(usePart(plug.also ?? NO_IDEAS, (all: Also) => all.ideas.length > 0)) === true;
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
      {line('Your coins', (x) => x.coins, false, [
        'Your coins',
        (t) => money(t.ahead && t.ahead.change - t.ahead.trades - t.ahead.byIdeas, true),
      ])}
      {line('Your trades', (x) => x.trading, false, [
        hasIdeas ? 'Your trades, ideas and copies, incl. exits' : 'Your trades, incl. exits',
        (t) => money(t.ahead && t.ahead.trades + t.ahead.byIdeas, true),
      ])}
      {line('Funding', (x) => x.funding, false, ['Stop losses reached', (t) => ended(t, 'stop')])}
      {line('Fees', (x) => x.fees, false, ['Take profits hit', (t) => ended(t, 'target')])}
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
          to={placePage(p.where)}
          face={<Sign of={SIGN[p.where]} />}
          name={PLACE[p.where]}
          more={p.aside ? 'not counted' : p.where === 'wallet' ? '' : heldShort(p)}
          b={p.read === 'unknown' ? 'Not read' : p.aside ? cash(p.value) : <At of={(t) => money(t.place(p.where))}>{cash(p.value)}</At>}
        />
      ))}
      {elsewhere.flatMap(linesElsewhere).map((x) => (
        <Row
          key={x.id}
          id={`other:${x.id}`}
          face={<Sign of="wallet" />}
          name={x.name}
          b={x.amount === null ? 'Not read' : cash(x.amount)}
        />
      ))}
      {gaps
        ?.filter((g) => !g.aside)
        .map((g) => (
          <Words key={g.id} warn>
            {gapLine(g)}
          </Words>
        ))}
      <Row id="add" to={{ k: 'add' }} face={<Sign of="in" />} name="Add money" />
      <Row id="send" to={{ k: 'people' }} face={<Sign of="person" />} name="Send money" />
    </>
  );
  const months = papers?.length ? (
    <>
      <Part id="months" to={{ k: 'months' }} name="Month by month" b="at the end" />
      {papers.slice(0, 8).map((s) => (
        <Fact key={s.id} name={s.name} b={cash(s.end)} title={s.running ? undefined : everywhere(s.to)} />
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
    may = useLeaves(p),
    byName = useByName(p),
    mine = (useKnown(plug.holdings) ?? []).filter((h) => h.where === where && !h.onItsWay),
    ways = useSomeRead(plug.money?.ways),
    /** The span Home opens with: its prices are there already, and a month reads those of every coin first. */ [range, set] =
      useState<Range>('1W'),
    trades = where === 'trading',
    points = useKnown(trades ? plug.worth(range, 'place') : undefined),
    today = useMadeInADay(trades ? 'place' : null, p?.value),
    done = useKnown(plug.trades) ?? [],
    { leave } = useContext(HouseIs),
    { rows } = useCol();
  useKnown(plug.money?.feeCoinFrom);
  if (!p || !may)
    return (
      <>
        <Head face={<Sign of={SIGN[where]} />} name={NAME[where]} />
        <Why className="empty" what={NAME[where]} of={[plug.money?.places]} none="Nothing of yours is kept here." />
      </>
    );
  const others = (['trading', 'wallet', 'spending'] as const).filter((x) => x !== where);
  return (
    <>
      <Head
        face={<Sign of={SIGN[where]} />}
        name={PLACE[where]}
        sub={where === 'trading' ? heldAt(p) : p.keptBy ? `Kept by: ${p.keptBy}` : ''}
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
        {/* "Can leave now $0.00" over money that can be paid this moment would read as a no */}
        {byName && may.amount !== null && cmp(may.amount, '0') <= 0 ? null : (
          <Fact name={may.label} b={may.amount === null ? notSaid(p) : cash(may.amount)} />
        )}
        <BecauseOf of={p.because} />
        {byName ? (
          <>
            <Fact name="Can be paid by name now, free" b={cash(byName.amount)} />
            <Words>{byName.needs}.</Words>
          </>
        ) : null}
        {(byName?.stuck ?? p.stuck).map((s) => (
          <div key={s.why}>
            <Part whole name={s.words} b={cash(s.amount)} />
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
        {byName ? <Row id="pay" to={{ k: 'pay' }} face={<Sign of="person" />} name="Pay somebody by name" /> : null}
        {ways.some((w) => w.from === where && w.to === 'somebody') ? (
          <Row id="send" to={{ k: 'people' }} face={<Sign of="person" />} name={byName ? 'Send to an address' : 'Send money'} />
        ) : null}
        {where === 'ideas' && leave ? (
          <AlonePages
            plug={plug}
            leave={leave}
            row={({ id, sign, name, go }) => <Row key={id} id={id} press={go} face={<Sign of={sign} />} name={name} />}
          />
        ) : null}
        {where === 'savings' && leave ? (
          <Row id="savings" press={() => leave({ room: 'more', part: 'savings' })} face={<Sign of="go" />} name="Open your savings" />
        ) : null}
        <Part name="Balance" a="amount" b="worth" c="24h" />
        {mine
          .sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0))
          .map((h) => (
            <Row
              key={h.asset}
              id={`have:${h.asset}`}
              to={h.asset === 'USDC' ? null : { k: 'coin', id: h.asset }}
              face={<Face of={h.asset} />}
              name={h.asset === 'USDC' ? 'Dollars' : (h.name ?? h.asset)}
              more={where === 'wallet' && isFeeCoin(plug, h.asset) ? feeCoinWords(plug, h.asset, 'Pays network fees') : null}
              a={h.asset === 'USDC' ? '' : many(h.amount)}
              b={cash(inCents(h))}
              c={h.asset === 'USDC' ? '' : <span className={tone(h.change24h, 4)}>{pct(h.change24h)}</span>}
            />
          ))}
        {!mine.length ? <p className="empty">{p.read === 'unknown' ? 'Balance unknown right now.' : 'No balance yet.'}</p> : null}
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
                      more={`${t.side}${t.ended === 'by hand' || t.ended === 'unknown' ? '' : t.ended === 'stop' ? ', at stop loss' : t.ended === 'target' ? ', at take profit' : ', liquidated'}`}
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

export const NO_WAY_IN = 'No deposit method is available to you right now.';
/** Why there is nothing to send. A wallet that couldn’t be read is never called empty. */
function NothingToSend(): JSX.Element {
  const money = usePlug().money,
    unread = useKnown(money?.gaps)?.find((g) => g.id.startsWith('wallet-')),
    trading = useKnown(money?.ways)?.find((w) => w.from === 'trading' && w.to === 'somebody');
  if (trading) return <Words>{trading.off?.words ?? `You can send up to ${gets(canGo(trading))} from your trading account.`}</Words>;
  return unread ? (
    <Words warn>{`${unread.words}. Funds there can’t be sent until it can be.`}</Words>
  ) : (
    <Why what="What you can send" of={[money?.ways, money?.gaps]} none="Nothing to send in your wallet." />
  );
}
export function People({ asset, amount, from = 'wallet' }: { asset?: string; amount?: string; from?: Where }): JSX.Element {
  const what = { ...(asset ? { asset } : {}), ...(amount ? { amount } : {}), ...(from === 'wallet' ? {} : { from }) };
  const plug = usePlug(),
    open = useOpen(),
    people = useKnown(plug.money?.people) ?? [],
    coins = (useKnown(plug.money?.ways) ?? []).filter((w) => w.to === 'somebody' && w.from === from && Number(w.most) > 0),
    [to, set] = useState(''),
    pay = usePay(),
    line = useTellsRoom(),
    /** There is no wrong field: a handle is paid by name, and a code or a link goes on to where it is read. */
    handle = pay ? handleIn(to) : null,
    /** People are paid in dollars, so an amount of another coin stays behind. */
    dollars = !asset || asset === 'USDC',
    read = pay && line && putAs(to)?.is === 'line' ? line : null,
    name = !looksUpNames(plug) && !handle && !read && !!to.trim() && !/^0(x|$)/i.test(to.trim()),
    stays = from === 'wallet' ? staysHome(plug) : null,
    ok = !!handle || !!read || (to.trim().length > 10 && !name),
    go = (): void => {
      if (handle) open('new', { k: 'pay', names: [handle], ...(amount && dollars ? { amount } : {}) }, true);
      else if (read) read(to.trim());
      else if (ok) open('new', { k: 'send', to: to.trim(), name: null, ...what }, true);
    },
    frozen = useFrozen(plug);
  return (
    <>
      <Head
        face={<Sign of="person" />}
        name={from === 'trading' ? 'Withdraw to an address' : asset ? `Send ${asset}` : 'Send money'}
        sub={from === 'trading' ? 'From trading' : 'To a saved name or an address'}
      />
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
        <Part name={from === 'trading' ? 'New address' : 'Somebody new'} />
        <Field label="To" wide value={to} set={set} placeholder="0x…" go={go} />
        {name ? <Words warn>{PASTE}</Words> : null}
        <Go kind="quiet" press={go} off={!ok}>
          {handle ? `Pay @${handle}${dollars ? '' : ' in dollars'}` : 'Go on'}
        </Go>
        {frozen ? <Words warn>{FROZEN}</Words> : coins.length ? <Part name="You can send" a="" b="at most" /> : <NothingToSend />}
        {(frozen ? [] : coins).map((w) => (
          <Row
            key={w.id}
            id={`can:${w.id}`}
            face={<Face of={w.asset} />}
            name={w.asset === 'USDC' ? 'Dollars' : w.asset}
            b={!w.most ? '–' : w.asset === 'USDC' ? gets(canGo(w)) : many(w.most)}
          />
        ))}
        {stays ? <Words>{stays}</Words> : null}
      </div>
    </>
  );
}

export function MoveIs({ id }: { id: string }): JSX.Element {
  const plug = usePlug(),
    money = plug.money!,
    { move: m, why } = useMove(id),
    speech = useBroughtIn(m),
    { say, heard } = speech,
    [code, type] = useState(''),
    [bad, tell] = useState<string | null>(null),
    [busy, work] = useState(false);
  useAsking();
  if (!m)
    return (
      <>
        <Head face={<Sign of="between" />} name={say('This move')} />
        <div className="empty">{why ? heard(why) : why}</div>
      </>
    );
  const reply = async (x: Parameters<typeof money.reply>[1]): Promise<void> => {
    if (busy) return;
    work(true);
    tell(null);
    const r = await money.reply(m.id, x).catch(() => ({ refused: 'x', words: 'No response. Check again in a moment.' }));
    work(false);
    if ('refused' in r) tell(r.words);
    else {
      type('');
      if (typeof x === 'object' && 'code' in x) void sign(money, m.id);
    }
  };
  const need = m.endedAt ? null : m.needs,
    o = moveSays(m, speech, (words) => words);
  return (
    <>
      <Head
        face={<Sign of={m.kind === 'send' ? 'person' : m.kind === 'deposit' ? 'in' : 'between'} />}
        name={o.lead}
        sub={o.under}
        figure={o.figure}
        more={speech.date(when(m.startedAt), m.startedAt)}
      />
      <div className="body">
        {o.now ? <p className="lead">{o.now}</p> : null}
        {m.problem ? <Words warn>{heard(m.problem)}</Words> : null}
        <WalletAsking />
        {need?.what === 'code' ? (
          <>
            <Words>{heard(need.words)}</Words>
            <Field
              main
              label={say('Code')}
              value={code}
              set={type}
              placeholder="123456"
              go={() => void reply({ code: code.trim() })}
              wrong={bad}
            />
            {bad ? <Words warn>{heard(bad)}</Words> : plug.mode === 'practice' ? <Words>{say('Any six digits work here.')}</Words> : null}
            <Go off={!/^\d{6}$/.test(code.trim()) || busy} press={() => void reply({ code: code.trim() })}>
              {say('Confirm the code')}
            </Go>
          </>
        ) : null}
        {need?.what === 'signature' ? (
          <>
            <Words>{heard(need.words)}</Words>
            {bad ? <Words warn>{heard(bad)}</Words> : null}
            <Go off={busy} press={() => void reply({ signature: 'yes' })}>
              {say('Sign it')}
            </Go>
          </>
        ) : null}
        {need?.what === 'go on' ? (
          <>
            <Words>{heard(need.words)}</Words>
            <Go off={busy} press={() => void reply('go on')}>
              {say('Go on')}
            </Go>
          </>
        ) : null}
        {bad && !need ? <Words warn>{heard(bad)}</Words> : null}
        {m.raise && !m.endedAt ? (
          <>
            <Words>{say('The network hasn’t taken it yet. It stays one payment and goes through once.')}</Words>
            <Go off={busy} press={() => void reply({ raise: m.raise!.most })}>
              {say('Raise the fee to at most {amount}', { amount: speech.money(sumIn(m.raise.asset, m.raise.most)) })}
            </Go>
          </>
        ) : null}
        <Part name={say('Step by step')} c={speech.lang === 'en' ? 'at' : ''} />
        {m.steps.map((s, i) => (
          <Fact
            key={i}
            name={
              <span
                className={s.state === 'now' ? 'warn' : s.state === 'failed' ? 'down' : ''}
                style={s.state === 'done' ? { color: 'var(--text)' } : undefined}
              >
                {stepSays(s.words, m.from.where, speech)}
              </span>
            }
            c={
              s.state === 'now' ? (
                // The countdown has English words; when it should be there stands above in any language.
                m.expected && !need && speech.lang === 'en' ? (
                  <Left to={m.expected} />
                ) : (
                  <span className="warn">{say('now')}</span>
                )
              ) : s.at ? (
                hour(s.at)
              ) : (
                s.due
              )
            }
          />
        ))}
        <Part name={say('The sum')} />
        {m.bankDelivery?.currency === 'IDR' ? <TestMoney /> : null}
        {o.facts.map(([name, value]) => (
          <Fact key={name} name={name}>
            {value ?? say('Not known')}
          </Fact>
        ))}
        {m.canStop && !m.endedAt ? (
          <Row
            id="stop"
            press={() => void reply('stop')}
            face={<Sign of="shut" />}
            name={say('Call it back')}
            more={say('nothing sent yet')}
          />
        ) : null}
        <SplitIt of={splitOf(m)} className="press quiet" />
        {m.proof ? <Fact name={proofSays(m.proof.words, speech)} /> : null}
        {speech.lang === 'en' ? <Moves name="All your moves" /> : null}
      </div>
    </>
  );
}
