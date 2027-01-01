import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { signOut } from '../../features/session/page-session';
import { clockTime } from '../../shared/time';
import { madeBy } from '../base/made';
import type { Dec, Draft, Exit, Known, Lasts, Live, Order, Outcome, Plug, Position, Preview, Reviewed, Side, Size } from '../plug';
import type { MarketsPart } from '../plug/markets';
import type { Money } from '../plug/money';
import type { Shared } from '../plug/shared';
import './bare.css';

/** The engine with nothing drawn around it: every figure and every action of the contract the new screens stand on. */

const useLive = <T,>(one: Live<T>): Known<T> => useSyncExternalStore(one.watch, one.read);
const NONE: Known<never> = { is: 'unknown', why: '' };
const NOTHING: Live<never> = { read: () => NONE, watch: () => () => undefined };

/** What a value is worth now: the value, its age when it is old, or why there is none. Never a zero for "not known". */
function Shown<T>({ of, name, children }: { of: Known<T>; name: string; children: (value: T) => ReactNode }) {
  if (of.is === 'loading') return <p role="status">{name}: reading…</p>;
  if (of.is === 'unknown')
    return (
      <p role="status">
        {name}: not known. {of.why}
      </p>
    );
  return (
    <>
      {of.is === 'old' ? (
        <p role="status">
          {name}: not fresh, from {time(of.at)}
        </p>
      ) : null}
      {children(of.value)}
    </>
  );
}

const time = (at: number) => clockTime(at, undefined, { seconds: true });
const orUnknown = (value: Dec | null | undefined) => value ?? 'not known';

export function Bare({ plug }: { plug: Plug }) {
  const [market, setMarket] = useState('BTC-PERP');
  return (
    <main className="bare">
      <h1>INTAFACED</h1>
      <Person plug={plug} />
      <Unanswered plug={plug} />
      <Markets plug={plug} market={market} onPick={setMarket} />
      <Price plug={plug} market={market} />
      <NewTrade key={market} plug={plug} market={market} />
      <TypedLine plug={plug} market={market} />
      <AccountLine plug={plug} />
      <Positions plug={plug} />
      <p data-bare="everything">
        <Do plug={plug} draft={{ do: 'close all' }} ready words="Close every position" />{' '}
        <Do plug={plug} draft={{ do: 'cancel', orders: 'all' }} ready words="Cancel every order" />
      </p>
      <Dangers plug={plug} />
      <SharedWithMe plug={plug} />
      <Orders plug={plug} />
      <Waiting plug={plug} market={market} />
      {plug.daily ? <Around daily={plug.daily} market={market} /> : null}
      <Fills plug={plug} />
      <What plug={plug} of="trading" name="What changed in trading" />
      <What plug={plug} of="everything" name="What changed in everything" />
      {plug.money ? <MoneyRooms money={plug.money} /> : null}
    </main>
  );
}

function Person({ plug }: { plug: Plug }) {
  const who = useLive(plug.who);
  return (
    <section aria-label="Person">
      <Shown of={who} name="You">
        {(one) => (
          <p data-bare="who">
            {one.as === 'visitor' ? 'Not signed in.' : `Signed in${one.name ? ` as ${one.name}` : ''}.`} {one.blocked ?? 'You can trade.'}{' '}
            {one.next ? <button onClick={() => void one.next?.start()}>{one.next.words}</button> : null}{' '}
            {one.as === 'person' ? <button onClick={() => void signOut()}>Sign out</button> : null}
          </p>
        )}
      </Shown>
    </section>
  );
}

function Unanswered({ plug }: { plug: Plug }) {
  const holds = useLive(plug.holds);
  const told = useLive(plug.told ?? NOTHING);
  return (
    <section aria-label="Orders without an answer">
      <Shown of={holds} name="Orders without an answer">
        {(all) => (
          <ul data-bare="holds">
            {all.map((one) => (
              <li key={`${one.market}:${one.since}`}>{one.words}</li>
            ))}
          </ul>
        )}
      </Shown>
      {'value' in told ? (
        <ul data-bare="told">
          {told.value.map((one) => (
            <li key={`${one.market}:${one.at}`}>{one.words}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function Markets({ plug, market, onPick }: { plug: Plug; market: string; onPick: (market: string) => void }) {
  const markets = useLive(plug.markets);
  return (
    <Shown of={markets} name="Markets">
      {(all) => (
        <label>
          Market{' '}
          <select value={market} onChange={(event) => onPick(event.target.value)}>
            {all.some((one) => one.id === market) ? null : <option value={market}>{market}</option>}
            {all.map((one) => (
              <option key={one.id} value={one.id}>
                {one.id}
                {one.open ? '' : ` (${one.closed})`}
              </option>
            ))}
          </select>
        </label>
      )}
    </Shown>
  );
}

const levels = (rows: readonly { price: Dec; size: Dec }[]) =>
  rows
    .slice(0, 3)
    .map((one) => `${one.size} at ${one.price}`)
    .join(', ') || 'nobody';

function Price({ plug, market }: { plug: Plug; market: string }) {
  const quote = useLive(plug.quote(market));
  const book = useLive(plug.book(market));
  const [step, setStep] = useState('');
  const far = useLive(step ? plug.book(market, step) : NOTHING);
  const prints = useLive(plug.prints(market));
  const candles = useLive(plug.candles(market, '1h'));
  return (
    <section aria-label="Price">
      <Shown of={quote} name="Price">
        {(one) => (
          <p>
            Mark <b data-bare="mark">{one.mark}</b>, last <span data-bare="last">{orUnknown(one.last)}</span>, bid {orUnknown(one.bid)}, ask{' '}
            {orUnknown(one.ask)}, 24 hours {orUnknown(one.low24h)} to {orUnknown(one.high24h)}
          </p>
        )}
      </Shown>
      <Shown of={book} name="Book">
        {(one) => (
          <p data-bare="book">
            Buyers: {levels(one.bids)}. Sellers: {levels(one.asks)}.
          </p>
        )}
      </Shown>
      <p>
        <Field name="In steps of" value={step} onChange={setStep} />
      </p>
      {step ? (
        <Shown of={far} name="Book in steps">
          {(one) => (
            <p data-bare="far-book">
              {one.bids.length} steps of buyers, down to {one.bids.at(-1)?.price}: {levels(one.bids)}. {one.asks.length} of sellers, up to{' '}
              {one.asks.at(-1)?.price}: {levels(one.asks)}. {one.seen ? `Seen whole at ${time(one.seen)}.` : 'Only the live levels.'}
            </p>
          )}
        </Shown>
      ) : null}
      <Shown of={prints} name="Trades">
        {(all) => <p data-bare="prints">Trades: {all[0] ? `${all.length}, the newest ${all[0].size} at ${all[0].price}` : 'none yet'}</p>}
      </Shown>
      <Shown of={candles} name="Candles">
        {(all) => (
          <p data-bare="candles">
            Candles of one hour: {all.length}, the newest closes at {all.at(-1)?.c ?? 'none'}
          </p>
        )}
      </Shown>
    </section>
  );
}

function NewTrade({ plug, market }: { plug: Plug; market: string }) {
  const [side, setSide] = useState<Side>('long');
  const [kind, setKind] = useState<'market' | 'limit'>('market');
  const [unit, setUnit] = useState<Extract<Size['in'], 'base' | 'quote' | 'risk'>>('base');
  const [amount, setAmount] = useState('');
  const [price, setPrice] = useState('');
  const [stop, setStop] = useState('');
  const [noStop, setNoStop] = useState(false);
  const [target, setTarget] = useState('');
  const draft: Draft = {
    do: 'open',
    market,
    side,
    size: { in: unit, amount: amount.trim() || '0' },
    kind,
    ...(kind === 'limit' ? { price: price.trim() } : {}),
    stop: noStop ? 'none' : stop.trim(),
    target: target.trim() || 'none',
  };
  const ready = amount.trim() !== '' && (noStop || stop.trim() !== '') && (kind === 'market' || price.trim() !== '');
  return (
    <section aria-label="Order">
      <h2>New trade</h2>
      <p>
        <label>
          Side{' '}
          <select value={side} onChange={(event) => setSide(event.target.value as Side)}>
            <option value="long">long</option>
            <option value="short">short</option>
          </select>
        </label>{' '}
        <label>
          Kind{' '}
          <select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
            <option value="market">market</option>
            <option value="limit">limit</option>
          </select>
        </label>{' '}
        <Field name="Size" value={amount} onChange={setAmount} />{' '}
        <label>
          Counted in{' '}
          <select value={unit} onChange={(event) => setUnit(event.target.value as typeof unit)}>
            <option value="base">coins</option>
            <option value="quote">dollars</option>
            <option value="risk">the most I may lose</option>
          </select>
        </label>{' '}
        {kind === 'limit' ? <Field name="Price" value={price} onChange={setPrice} /> : null}
      </p>
      <p>
        <Field name="Stop" value={stop} onChange={setStop} disabled={noStop} />{' '}
        <label>
          <input type="checkbox" checked={noStop} onChange={(event) => setNoStop(event.target.checked)} /> no stop
        </label>{' '}
        <Field name="Take profit" value={target} onChange={setTarget} />
      </p>
      <Figures of={useLive(previewOf(plug, draft))} />
      <Do plug={plug} draft={draft} ready={ready} words="Review this trade" />
      <Leverage key={market} plug={plug} market={market} />
    </section>
  );
}

function Leverage({ plug, market }: { plug: Plug; market: string }) {
  const [leverage, setLeverage] = useState('');
  const markets = useLive(plug.markets);
  const alone = 'value' in markets && markets.value.some((one) => one.id === market && one.isolatedOnly);
  const draft = { do: 'leverage', market, leverage: leverage.trim(), marginMode: alone ? 'isolated' : 'cross' } as const;
  return (
    <p data-bare="leverage">
      <Field name="Leverage" value={leverage} onChange={setLeverage} />{' '}
      <Do plug={plug} draft={draft} ready={leverage.trim() !== ''} words="Set the leverage" />
    </p>
  );
}

/** "long eth 300 stop 3%": what was understood, word by word, and the same review as every other button. */
function TypedLine({ plug, market }: { plug: Plug; market: string }) {
  const [line, setLine] = useState('');
  const { draft, parts, problems, next } = plug.say(line, market);
  return (
    <section aria-label="Typed trade">
      <h2>Type a trade</h2>
      <p>
        <label>
          Line <input size={50} value={line} onChange={(event) => setLine(event.target.value)} />
        </label>{' '}
        {draft ? <Do key={JSON.stringify(draft)} plug={plug} draft={draft} ready words="Review this line" /> : null}
      </p>
      <p data-bare="parts">{parts.map((one) => `${one.text}: ${one.means ?? 'not understood'}`).join(', ')}</p>
      <ul data-bare="said">
        {problems.map((one) => (
          <li key={one.words}>
            {one.weight === 'stops' ? 'Not possible' : 'Careful'}: {one.words}
          </li>
        ))}
        {next.map((one) => (
          <li key={one}>
            <button onClick={() => setLine(one)}>{one}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Orders that wait for a price or a candle: what is typed, what waits, and the one review for what asks. */
function Waiting({ plug, market }: { plug: Plug; market: string }) {
  const [line, setLine] = useState('');
  const [told, setTold] = useState('');
  const { waits } = plug;
  const all = useLive(waits ?? NOTHING);
  if (!waits) return null;
  const now = line ? waits.look(line, market) : null;
  const ask = now?.ask;
  const say = (answer: { id: string } | { words: string }, good: string) => setTold('words' in answer ? answer.words : good);
  return (
    <section aria-label="Orders that wait">
      <h2>Orders that wait</h2>
      <p>
        <label>
          When <input size={60} value={line} onChange={(event) => setLine(event.target.value)} />
        </label>{' '}
        <button disabled={!ask} onClick={() => ask && void waits.make(ask).then((answer) => say(answer, 'It waits.'))}>
          Ask me then
        </button>{' '}
        <span role="status" data-bare="wait-told">
          {told}
        </span>
      </p>
      {now ? (
        <p data-bare="wait-look">
          {now.problem ?? `When ${now.words}: ${now.act}. ${now.effect} ${now.warns ?? ''}`}{' '}
          {now.next.map((one) => (
            <button key={one} onClick={() => setLine(one)}>
              {one}
            </button>
          ))}
        </p>
      ) : null}
      <Shown of={all} name="Upcoming activity">
        {(rows) => (
          <ul data-bare="waits">
            {rows.length === 0 ? <li>Nothing waits.</li> : null}
            {rows.map((one) => (
              <li key={one.id} data-state={one.state}>
                When {one.words}: {one.act} ({one.state}, until {time(one.until)}). {one.happened?.words} {one.why}{' '}
                {one.state === 'ready' && one.draft ? <Do plug={plug} draft={one.draft} ready words="Review what waited" /> : null}{' '}
                <button onClick={() => void waits.drop(one.id).then((answer) => say(answer, 'It doesn’t wait any more.'))}>
                  {one.state === 'ready' ? 'Let it pass' : 'Take it away'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Shown>
    </section>
  );
}

/** A person's lists and price alerts. */
function Around({ daily, market }: { daily: MarketsPart; market: string }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [again, setAgain] = useState(false);
  const [told, setTold] = useState('');
  const [lists, alerts, ways] = [useLive(daily.lists), useLive(daily.alerts), useLive(daily.alerts.ways)];
  const { way, away, problem } = daily.alerts.look({ market, price, again });
  const say = (asked: Promise<object>, good: string) =>
    void asked.then((answer) => setTold('refused' in answer && 'words' in answer ? String(answer.words) : good));
  return (
    <section aria-label="Lists and alerts">
      <h2>Lists and alerts</h2>
      <p role="status" data-bare="around-told">
        {told}
      </p>
      <p>
        <Field name="List name" value={name} onChange={setName} />{' '}
        <button onClick={() => say(daily.lists.make(name, [market]), 'The list is there.')}>Make a list with {market}</button>
      </p>
      <Shown of={lists} name="Lists">
        {(rows) => (
          <ul data-bare="lists">
            {rows.map((one) => (
              <li key={one.id}>
                {one.name}: {one.markets.join(', ') || 'empty'}{' '}
                <button onClick={() => say(daily.lists.change(one.id, { add: [market] }), 'Added.')}>Add {market}</button>{' '}
                <button onClick={() => say(daily.lists.change(one.id, { remove: [market] }), 'Taken out.')}>Take {market} out</button>{' '}
                <button onClick={() => say(daily.lists.drop(one.id), 'The list is gone.')}>Drop</button>
              </li>
            ))}
          </ul>
        )}
      </Shown>
      <p>
        <Field name="Alert price" value={price} onChange={setPrice} />{' '}
        <label>
          <input type="checkbox" checked={again} onChange={(event) => setAgain(event.target.checked)} /> Every time
        </label>{' '}
        <button onClick={() => say(daily.alerts.make({ market, price, again }), 'The alert is set.')}>Set an alert</button>{' '}
        <span data-bare="alert-look">{problem ?? `Rings when it goes ${way} by ${away}.`}</span>
      </p>
      <Shown of={alerts} name="Alerts">
        {({ list, watched, room }) => (
          <ul data-bare="alerts" data-watched={watched} data-room={room ?? 'not known'}>
            {list.map((one) => (
              <li key={one.id} data-state={one.state}>
                {one.market} {one.way} to {one.price} ({one.state}
                {one.again ? ', every time' : ''}){one.rang ? ` rang at ${one.rang.price}` : ''} {one.why}{' '}
                <button onClick={() => say(daily.alerts.change(one.id, { price }), 'It has the other price.')}>
                  Give it the price above
                </button>{' '}
                <button onClick={() => say(daily.alerts.pause(one.id, one.state !== 'paused'), 'Done.')}>
                  {one.state === 'paused' ? 'Go on' : 'Pause'}
                </button>{' '}
                <button onClick={() => say(daily.alerts.remove(one.id), 'The alert is gone.')}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </Shown>
      <Shown of={ways} name="How alerts reach you">
        {(all) => (
          <ul data-bare="ways">
            {all.map((one) => (
              <li key={one.id} data-state={one.state}>
                {one.id}: {one.words}{' '}
                <button onClick={() => say(daily.alerts.turn(one.id, one.state !== 'on'), 'Done.')}>
                  {one.state === 'on' ? 'Switch off' : 'Switch on'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Shown>
    </section>
  );
}

/** A preview is asked for again at every look. It is one value until its words change, as React wants it. */
let last: { said: string; known: Known<Preview> } | null = null;
const previewOf = (plug: Plug, draft: Draft): Live<Preview> => ({
  read() {
    const value = plug.preview(draft);
    const said = JSON.stringify(value);
    if (last?.said !== said) last = { said, known: { is: 'known', value, at: Date.now() } };
    return last!.known;
  },
  watch(onChange) {
    const every = setInterval(onChange, 500);
    return () => clearInterval(every);
  },
});

function Field(props: { name: string; value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const { name, value, onChange, disabled } = props;
  return (
    <label>
      {name} <input inputMode="decimal" size={10} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function Figures({ of }: { of: Known<Preview> }) {
  return (
    <Shown of={of} name="Figures">
      {(one) => (
        <ul data-bare="preview">
          {one.problems.map((problem) => (
            <li key={`${problem.field}:${problem.words}`} data-bare="problem">
              {problem.weight === 'stops' ? 'Not possible' : 'Careful'}: {problem.words}{' '}
              {problem.next ? <button onClick={() => void problem.next?.start()}>{problem.next.words}</button> : null}
            </li>
          ))}
          <li>
            Size {orUnknown(one.size)}, value {orUnknown(one.value)}, margin {orUnknown(one.margin)}
          </li>
          <li>
            Average price {orUnknown(one.price)}, worst {orUnknown(one.worst)}, slippage {orUnknown(one.slippage)}
          </li>
          <li>
            Fee <span data-bare="fee">{orUnknown(one.fee)}</span>
            {one.feeParts ? ` (exchange ${one.feeParts.venue}, INTAFACED ${one.feeParts.platform})` : ''}, in and out{' '}
            <span data-bare="in-and-out">{orUnknown(one.inAndOut?.total)}</span>
          </li>
          <li>
            Liquidation {one.noLiquidationAfter ? 'none' : orUnknown(one.liquidation.after)}, at the stop {orUnknown(one.ifStop)}, at the
            target {orUnknown(one.ifTarget)}
            {one.ownIfStop === undefined ? null : `. This order alone: ${orUnknown(one.ownIfStop)} at its stop`}
          </li>
          <li>
            Free <span data-bare="free-now">{orUnknown(one.before.free)}</span> now, {orUnknown(one.after.free)} after
          </li>
        </ul>
      )}
    </Shown>
  );
}

type Doing =
  | { at: 'idle' }
  | { at: 'reviewing' }
  | { at: 'refused'; words: string }
  | { at: 'reviewed'; order: Reviewed; lasts: Lasts | null }
  | { at: 'sending'; order: Reviewed }
  | { at: 'answered'; outcome: Outcome };

/** One review before anything goes out, the same from every button on this page. A press more is the engine's to refuse. */
function Do({ plug, draft, ready, words }: { plug: Plug; draft: Draft; ready: boolean; words: string }) {
  const [now, setNow] = useState<Doing>({ at: 'idle' });
  const ask = async () => {
    setNow({ at: 'reviewing' });
    const answer = await plug.review(draft);
    setNow(
      'refused' in answer ? { at: 'refused', words: answer.words } : { at: 'reviewed', order: answer, lasts: plug.lasts?.(draft) ?? null },
    );
  };
  const go = async (order: Reviewed) => {
    setNow({ at: 'sending', order });
    const outcome = await plug.send(order);
    setNow({ at: 'answered', outcome });
  };
  return (
    <span data-bare="do" data-at={now.at}>
      <button disabled={!ready || now.at === 'reviewing' || now.at === 'sending'} onClick={() => void ask()}>
        {words}
      </button>
      {now.at === 'refused' ? <span role="alert"> Nothing was sent: {now.words}</span> : null}
      {now.at === 'reviewed' || now.at === 'sending' ? (
        <span>
          {' '}
          <span data-bare="reviewed">{now.order.words}</span>{' '}
          {now.at === 'reviewed' && now.lasts ? <span data-bare="lasts">{lastsWords(now.lasts)}</span> : null}{' '}
          <button onClick={() => void go(now.order)}>Send</button>{' '}
          <button disabled={now.at === 'sending'} onClick={() => setNow({ at: 'idle' })}>
            Leave it
          </button>
        </span>
      ) : null}
      {now.at === 'answered' ? (
        <span role="status" data-bare="answer" data-result={now.outcome.result}>
          {' '}
          {answerWords(now.outcome)}
        </span>
      ) : null}
    </span>
  );
}

function lastsWords({ now, after, of }: Lasts): string {
  const days = (one: Lasts['now']) => (one ? `${one.days} days${one.over ? ' or longer' : ''}` : 'nothing open');
  return `In the last ${of} days it would have lasted ${days(now)} as it is, and ${days(after)} with this.`;
}

function answerWords(outcome: Outcome): string {
  if (outcome.result !== 'accepted') return outcome.words;
  const got = outcome.price === null ? outcome.filled : `${outcome.filled} at ${outcome.price}`;
  const parts = (outcome.parts ?? []).map((one) => ` ${one.state}: ${one.words}`).join('');
  return `Accepted. Filled ${got}. ${outcome.protected ? 'The stop is in place.' : 'No stop is in place.'}${parts}`;
}

function AccountLine({ plug }: { plug: Plug }) {
  const account = useLive(plug.account);
  const day = useLive(plug.change('1D', 'place'));
  return (
    <section aria-label="Account">
      <h2>Trading account</h2>
      <Shown of={account} name="Account">
        {(one) => (
          <p>
            Equity <b data-bare="equity">{one.equity}</b>, free <span data-bare="free">{one.free}</span>, can leave{' '}
            <span data-bare="withdrawable">{one.unread?.includes('withdrawable') ? 'not known' : one.withdrawable}</span>, margin{' '}
            {one.marginUsed}, open profit {one.openProfit}, last 24 hours{' '}
            <span data-bare="today">{'value' in day ? madeBy(day.value) : 'not known'}</span>
          </p>
        )}
      </Shown>
    </section>
  );
}

function Table<T>(props: { of: Live<readonly T[]>; name: string; heads: string[]; none: string; row: (one: T) => ReactNode }) {
  const { of, name, heads, none, row } = props;
  const now = useLive(of);
  return (
    <section aria-label={name}>
      <h2>{name}</h2>
      <Shown of={now} name={name}>
        {(all) =>
          all.length === 0 ? (
            <p>{none}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  {heads.map((one) => (
                    <th key={one}>{one}</th>
                  ))}
                </tr>
              </thead>
              <tbody>{all.map(row)}</tbody>
            </table>
          )
        }
      </Shown>
    </section>
  );
}

/** What could cost the most, worst first, each with the same one review behind its button, and what stays when the page closes. */
function Dangers({ plug }: { plug: Plug }) {
  const dangers = useLive(plug.dangers);
  const leaving = useLive(plug.walkAway ?? plug.leaving ?? NOTHING);
  return (
    <section aria-label="What can hurt me">
      <h2>What can hurt me?</h2>
      <Shown of={dangers} name="What can hurt me">
        {(all) => (
          <ol data-bare="dangers">
            {all.length === 0 ? <li>Nothing that can be worked out.</li> : null}
            {all.map((one) => (
              <li key={`${one.kind}:${one.market}`} data-kind={one.kind} data-cost={one.cost ?? ''}>
                {one.words}{' '}
                {one.fix ? <Do key={JSON.stringify(one.fix)} plug={plug} draft={one.fix} ready words="Review the way out" /> : null}
              </li>
            ))}
          </ol>
        )}
      </Shown>
      <Shown of={leaving} name="When you leave">
        {(one) => (
          <>
            <p data-bare="leaving">
              {one.words} {one.fix ? <Do key={JSON.stringify(one.fix)} plug={plug} draft={one.fix} ready words="Review the stop" /> : null}
            </p>
            <h3>Can I walk away?</h3>
            {one.walk ? (
              <p data-bare="walk" data-is={one.walk.is}>
                {one.walk.words}. {one.walk.line}{' '}
                {one.walk.fix ? (
                  <Do key={JSON.stringify(one.walk.fix)} plug={plug} draft={one.walk.fix} ready words="Review what is missing" />
                ) : null}
              </p>
            ) : (
              <p>Still reading.</p>
            )}
          </>
        )}
      </Shown>
    </section>
  );
}

const exitWords = (one: Position, exit: Exit | null) =>
  one.guardsRead === 'unknown' || one.guardsRead === 'old' ? 'not known' : exit ? `${exit.trigger} (${orUnknown(exit.result)})` : 'none';

function Positions({ plug }: { plug: Plug }) {
  return (
    <Table
      of={plug.positions}
      name="Positions"
      none="You have no positions."
      heads={['Market', 'Side', 'Size', 'Entry', 'Mark', 'Profit', 'Liquidation', 'Stop', 'Take profit', 'Change']}
      row={(one) => (
        <tr key={`${one.market}:${one.side}`} data-bare={`position ${one.market}`}>
          <td>{one.market}</td>
          <td>
            {one.side} {one.leverage}x
          </td>
          <td>{one.size}</td>
          <td>
            {one.entry}
            {one.breakEven === undefined ? '' : `, even at ${one.breakEven ?? 'any price'}`}
          </td>
          <td>{one.mark}</td>
          <td>{one.profit}</td>
          <td>{one.liquidation ?? (one.unread?.includes('liquidation') ? 'not known' : 'none')}</td>
          <td>{exitWords(one, one.stop)}</td>
          <td>{exitWords(one, one.target)}</td>
          <td>
            <Change plug={plug} market={one.market} />{' '}
            {plug.shared ? <LinkTo of={plug.shared.link({ ...one, closedAt: null })} market={one.market} /> : null}
          </td>
        </tr>
      )}
    />
  );
}

function LinkTo({ of, market }: { of: Live<string | null>; market: string }) {
  const [asked, setAsked] = useState(false);
  const link = useLive(asked ? of : NOTHING);
  if (!asked) return <button onClick={() => setAsked(true)}>Link to this trade</button>;
  return (
    <Shown of={link} name="Link">
      {(one) => <span data-bare={`link ${market}`}>{one ?? 'This trade can’t be shared: its opening isn’t in your record.'}</span>}
    </Shown>
  );
}

/** Somebody's trade from the exchange's record, and the ordinary review for whoever takes it. */
function SharedWithMe({ plug }: { plug: Plug }) {
  const came = useLive(plug.shared?.came ?? NOTHING);
  const [typed, setTyped] = useState('');
  const link = typed.trim() || ('value' in came ? came.value : null);
  return (
    <section aria-label="Shared trade">
      <h2>Shared trade</h2>
      <p>
        <label>
          Link <input size={50} value={typed} onChange={(event) => setTyped(event.target.value)} />
        </label>
      </p>
      {plug.shared && link ? <TheirTrade key={link} plug={plug} shared={plug.shared} link={link} /> : null}
    </section>
  );
}

function TheirTrade({ plug, shared, link }: { plug: Plug; shared: Shared; link: string }) {
  const trade = useLive(shared.trade(link));
  const [risk, setRisk] = useState('');
  const [stop, setStop] = useState('');
  const [taken, setTaken] = useState<Draft | string | null>(null);
  const type = (set: (value: string) => void) => (value: string) => {
    set(value);
    setTaken(null);
  };
  const take = async () => {
    const answer = await shared.take(link, { risk, ...(stop ? { stop } : {}) });
    setTaken('refused' in answer ? answer.words : answer);
  };
  return (
    <Shown of={trade} name="Shared trade">
      {(one) => (
        <>
          <p data-bare="shared">
            {one.market} {one.side} {one.size} at {one.entry}, stop {one.stop?.price ?? 'none shown'}, target {one.target ?? 'none shown'}
            {one.closedAt === null ? '' : `, closed at ${one.exit}, result ${orUnknown(one.result)}`}
          </p>
          <p data-bare="taking">
            {one.taking.is === 'no' ? one.taking.words : `Can be taken, at worst at ${orUnknown(one.taking.worst)}.`}
          </p>
          <Field name="The most I may lose" value={risk} onChange={type(setRisk)} />{' '}
          {one.taking.is === 'open' && one.taking.needsStop ? <Field name="My stop" value={stop} onChange={type(setStop)} /> : null}{' '}
          <button disabled={!risk} onClick={() => void take()}>
            Take this trade
          </button>
          {typeof taken === 'string' ? <span role="alert"> Nothing was sent: {taken}</span> : null}
          {taken !== null && typeof taken !== 'string' ? <Do plug={plug} draft={taken} ready words="Review this trade" /> : null}
        </>
      )}
    </Shown>
  );
}

function Change({ plug, market }: { plug: Plug; market: string }) {
  const [stop, setStop] = useState('');
  const [at, setAt] = useState('');
  return (
    <>
      <Field name="New stop" value={stop} onChange={setStop} />{' '}
      <Do
        plug={plug}
        draft={{ do: 'protect', market, stop: stop.trim(), target: 'keep' }}
        ready={stop.trim() !== ''}
        words="Move the stop"
      />{' '}
      <Do plug={plug} draft={{ do: 'close', market, share: '0.5', kind: 'market' }} ready words="Close half" />{' '}
      <Do
        plug={plug}
        draft={{ do: 'close', market, share: '0.5', kind: 'market', stopTo: 'entry' }}
        ready
        words="Close half, stop to break-even"
      />{' '}
      <Field name="Take half at" value={at} onChange={setAt} />{' '}
      <Do
        plug={plug}
        draft={{ do: 'close', market, share: '0.5', kind: 'limit', price: at.trim() }}
        ready={at.trim() !== ''}
        words="Take half there"
      />{' '}
      <Do plug={plug} draft={{ do: 'flip', market }} ready words="Reverse" />{' '}
      <Do plug={plug} draft={{ do: 'close', market, share: '1', kind: 'market' }} ready words="Close all" />
    </>
  );
}

function ChangeOrder({ plug, id }: { plug: Plug; id: string }) {
  const [price, setPrice] = useState('');
  const [size, setSize] = useState('');
  const said = { ...(price.trim() ? { price: price.trim() } : {}), ...(size.trim() ? { size: size.trim() } : {}) };
  return (
    <>
      <Field name="New price" value={price} onChange={setPrice} /> <Field name="New size" value={size} onChange={setSize} />{' '}
      <Do
        plug={plug}
        draft={{ do: 'change order', orderId: id, ...said }}
        ready={price.trim() !== '' || size.trim() !== ''}
        words="Change it"
      />
    </>
  );
}

const atPrice = ({ trigger, price }: Order) => trigger ?? price ?? 'market';

function Orders({ plug }: { plug: Plug }) {
  return (
    <Table
      of={plug.orders}
      name="Orders"
      none="You have no open orders."
      heads={['Market', 'Side', 'Kind', 'Size', 'Filled', 'Price', 'Change']}
      row={(one) => (
        <tr key={one.id} data-bare={`order ${one.id}`}>
          <td>{one.market}</td>
          <td>{one.side}</td>
          <td>{one.kind}</td>
          <td>{one.size}</td>
          <td>{typeof one.filled === 'string' ? one.filled : 'Unknown'}</td>
          <td>{atPrice(one)}</td>
          <td>
            <ChangeOrder plug={plug} id={one.id} />{' '}
            <Do plug={plug} draft={{ do: 'cancel', orders: [one.id], market: one.market }} ready words="Cancel" />
          </td>
        </tr>
      )}
    />
  );
}

function Fills({ plug }: { plug: Plug }) {
  return (
    <Table
      of={plug.fills}
      name="Fills of the last seven days"
      none="Nothing was filled."
      heads={['At', 'Market', 'Side', 'Size', 'Price', 'Fee', 'Made']}
      row={(one) => (
        <tr key={one.id}>
          <td>{time(one.at)}</td>
          <td>{one.market}</td>
          <td>{one.side}</td>
          <td>{one.size}</td>
          <td>{one.price}</td>
          <td>{one.fee}</td>
          <td>{one.profit ?? ''}</td>
        </tr>
      )}
    />
  );
}

/** What a person's money did since the first day, in parts that add up. */
function What({ plug, of, name }: { plug: Plug; of: 'trading' | 'everything'; name: string }) {
  const change = useLive(plug.change('ALL', of));
  return (
    <section aria-label={name}>
      <h2>{name}</h2>
      <Shown of={change} name={name}>
        {(one) => (
          <p>
            {(['from', 'to', 'deposits', 'withdrawals', 'trading', 'coins', 'funding', 'fees'] as const).map((part) => (
              <span key={part}>
                {part} <b data-bare={`${of}-${part}`}>{one[part]}</b>{' '}
              </span>
            ))}
            {one.apart !== undefined && (
              <span>
                sub-accounts and vaults <b data-bare={`${of}-apart`}>{one.apart}</b>{' '}
              </span>
            )}
          </p>
        )}
      </Shown>
    </section>
  );
}

function MoneyRooms({ money }: { money: Money }) {
  const all = useLive(money.activity());
  return (
    <>
      <Table
        of={money.places}
        name="Places"
        none="No place."
        heads={['Where', 'Worth', 'Can leave', 'Read']}
        row={(one) => (
          <tr key={one.where}>
            <td>{one.name}</td>
            <td>{one.read === 'unknown' ? 'not known' : one.value}</td>
            <td>{one.read === 'unknown' ? 'not known' : one.mayLeave}</td>
            <td>{one.read}</td>
          </tr>
        )}
      />
      <Table
        of={money.ways}
        name="Ways"
        none="No way."
        heads={['Way', 'Most', 'Fee', 'Takes', 'Why not']}
        row={(one) => (
          <tr key={one.id}>
            <td>{one.id}</td>
            <td>{orUnknown(one.most)}</td>
            <td>
              {orUnknown(one.fee)} ({one.feeWords})
            </td>
            <td>{one.takes ?? 'not known'}</td>
            <td>{one.off?.words ?? ''}</td>
          </tr>
        )}
      />
      <section aria-label="Activity">
        <h2>Activity</h2>
        <Shown of={all} name="Activity">
          {({ lines, sums, gaps, coming = [] }) => (
            <>
              <p>
                {(['in', 'out', 'closed', 'funding', 'fees', 'net'] as const).map((part) => (
                  <span key={part}>
                    {part} <b data-bare={`sum-${part}`}>{orUnknown(sums?.[part] ?? null)}</b>{' '}
                  </span>
                ))}
              </p>
              {[...coming, ...gaps].map((gap) => (
                <p key={gap}>{gap}.</p>
              ))}
              <ul>
                {lines.map((one) => (
                  <li key={one.id}>
                    {one.words} {one.more ?? ''}: {orUnknown(one.effect)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Shown>
      </section>
    </>
  );
}
