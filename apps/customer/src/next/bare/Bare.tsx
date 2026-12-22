import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { reads } from '../live';
import { acts } from '../live/act';
import { signOut, wallet, walletNow } from '../live/services';
import type { Dec, Draft, Exit, Known, Live, Outcome, Position, Preview, Refused, Reviewed, Side, Size } from '../plug';
import { useLive } from './use';

/** What a value is worth now: the value, its age when it is old, or why there is none. Never a zero for "not known". */
function Shown<T>({ of, name, children }: { of: Known<T>; name: string; children: (value: T) => ReactNode }) {
  if (of.is === 'loading') return <p role="status">{name}: reading…</p>;
  if (of.is === 'unknown')
    return (
      <p>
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

const time = (at: number) => new Date(at).toISOString().slice(11, 19);
const orUnknown = (value: Dec | null) => value ?? 'not known';

export function Bare() {
  const [market, setMarket] = useState(() => /[\w:]+-(?:PERP|USDC)\b/.exec(location.pathname + location.search)?.[0] ?? 'BTC-PERP');
  return (
    <main className="bare">
      <h1>INTAFACED, the bare front</h1>
      <Person />
      <MarketPicker market={market} onPick={setMarket} />
      <Price market={market} />
      <OrderForm key={market} market={market} />
      <AccountLine />
      <Positions />
      <Orders />
      <Fills />
      <Holdings />
    </main>
  );
}

function Person() {
  const who = useLive(reads.who);
  const { status, wallets, address } = useSyncExternalStore(walletNow.watch, walletNow.read);
  return (
    <section aria-label="Person">
      <Shown of={who} name="You">
        {(one) => (
          <p data-bare="who">
            {one.as === 'visitor' ? 'Not signed in.' : `Signed in${one.name ? ` as ${one.name}` : ''}.`} {one.blocked ?? 'You can trade.'}{' '}
            {one.as === 'visitor' ? <a href="/login?front=old">Sign in</a> : <button onClick={() => void signOut()}>Sign out</button>}
          </p>
        )}
      </Shown>
      <p data-bare="wallet">
        Wallet: {status}
        {address ? ` ${address}` : ''}{' '}
        {status === 'connected' ? (
          <button onClick={wallet.disconnect}>Disconnect</button>
        ) : (
          wallets.map((one) => (
            <button key={one.info.uuid} onClick={() => void wallet.connect(one)}>
              Connect {one.info.name}
            </button>
          ))
        )}
      </p>
    </section>
  );
}

function MarketPicker({ market, onPick }: { market: string; onPick: (market: string) => void }) {
  const markets = useLive(reads.markets);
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

function Price({ market }: { market: string }) {
  const quote = useLive(reads.quote(market));
  const book = useLive(reads.book(market));
  const prints = useLive(reads.prints(market));
  const candles = useLive(reads.candles(market, '1h'));
  return (
    <section aria-label="Price">
      <Shown of={quote} name="Price">
        {(one) => (
          <p>
            <b data-bare="mark">{one.mark}</b> mark, last <span data-bare="last">{orUnknown(one.last)}</span>, bid{' '}
            <span data-bare="bid">{orUnknown(one.bid)}</span>, ask <span data-bare="ask">{orUnknown(one.ask)}</span>, 24h{' '}
            {orUnknown(one.change24h)}, funding {one.funding ? `${one.funding.rate} every ${one.funding.everyHours} h` : 'not known'}
          </p>
        )}
      </Shown>
      <Shown of={book} name="Book">
        {(one) => (
          <p data-bare="book">
            Book:{' '}
            {one.bids
              .slice(0, 3)
              .map((level) => `${level.size} at ${level.price}`)
              .join(', ') || 'no bids'}{' '}
            |{' '}
            {one.asks
              .slice(0, 3)
              .map((level) => `${level.size} at ${level.price}`)
              .join(', ') || 'no asks'}
          </p>
        )}
      </Shown>
      <Shown of={prints} name="Trades">
        {(all) => (
          <p>
            Trades:{' '}
            {all
              .slice(0, 3)
              .map((one) => `${time(one.at)} ${one.unsided ? '' : `${one.side} `}${one.size} at ${one.price}`)
              .join(', ') || 'none yet'}
          </p>
        )}
      </Shown>
      <Shown of={candles} name="Candles">
        {(all) => (
          <p>
            Candles (1h): {all.length}, the newest closes at {all.at(-1)?.c ?? 'none'}
          </p>
        )}
      </Shown>
    </section>
  );
}

function OrderForm({ market }: { market: string }) {
  const [side, setSide] = useState<Side>('long');
  const [kind, setKind] = useState<'market' | 'limit'>('market');
  const [unit, setUnit] = useState<Size['in']>('base');
  const [amount, setAmount] = useState('');
  const [price, setPrice] = useState('');
  const [stop, setStop] = useState('');
  const [noStop, setNoStop] = useState(false);
  const [target, setTarget] = useState('');
  const [leverage, setLeverage] = useState('');
  const draft: Draft = {
    do: 'open',
    market,
    side,
    size: { in: unit, amount: amount.trim() },
    kind,
    ...(kind === 'limit' ? { price: price.trim() } : {}),
    ...(leverage.trim() ? { leverage: leverage.trim() } : {}),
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
          in{' '}
          <select value={unit} onChange={(event) => setUnit(event.target.value as Size['in'])}>
            <option value="base">coins</option>
            <option value="quote">dollars</option>
            <option value="risk">the most I may lose</option>
          </select>
        </label>{' '}
        {kind === 'limit' ? <Field name="Price" value={price} onChange={setPrice} /> : null}{' '}
        <Field name="Leverage" value={leverage} onChange={setLeverage} />
      </p>
      <p>
        <Field name="Stop" value={stop} onChange={setStop} disabled={noStop} />{' '}
        <label>
          <input type="checkbox" checked={noStop} onChange={(event) => setNoStop(event.target.checked)} /> no stop
        </label>{' '}
        <Field name="Target" value={target} onChange={setTarget} />
      </p>
      {ready ? <Previewed draft={draft} /> : <p>Give a size and a stop, or say that you want no stop.</p>}
      <Do draft={draft} ready={ready} words="Review this trade" />
    </section>
  );
}

function Field({
  name,
  value,
  onChange,
  disabled,
}: {
  name: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <label>
      {name} <input inputMode="decimal" size={10} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function Previewed({ draft }: { draft: Draft }) {
  if (!acts.preview) return null;
  return <PreviewLines of={acts.preview(draft)} />;
}

function PreviewLines({ of }: { of: Preview }) {
  return (
    <ul data-bare="preview">
      {of.problems.map((one) => (
        <li key={`${one.field}:${one.words}`} role="alert">
          {one.weight === 'stops' ? 'Not possible' : 'Careful'}: {one.words}
        </li>
      ))}
      <li>
        Size {orUnknown(of.size)}, value {orUnknown(of.value)}, margin {orUnknown(of.margin)}
      </li>
      <li>
        Average price {orUnknown(of.price)}, worst {orUnknown(of.worst)}, fee {orUnknown(of.fee)}
      </li>
      <li>
        Liquidation {orUnknown(of.liquidation.before)} before, {orUnknown(of.liquidation.after)} after
      </li>
      <li>
        At the stop {orUnknown(of.ifStop)}, at the target {orUnknown(of.ifTarget)}
      </li>
    </ul>
  );
}

type Doing =
  | { at: 'idle' }
  | { at: 'reviewing' }
  | { at: 'refused'; words: string }
  | { at: 'reviewed'; order: Reviewed }
  | { at: 'sending'; order: Reviewed }
  | { at: 'answered'; outcome: Outcome };

/** One review before anything goes out, the same from every button on this page. */
function Do({ draft, ready, words }: { draft: Draft; ready: boolean; words: string }) {
  const [now, setNow] = useState<Doing>({ at: 'idle' });
  const { review, send } = acts;
  const ask = async () => {
    if (!review) return;
    setNow({ at: 'reviewing' });
    const answer: Reviewed | Refused = await review(draft);
    setNow('refused' in answer ? { at: 'refused', words: answer.words } : { at: 'reviewed', order: answer });
  };
  const go = async (order: Reviewed) => {
    if (!send) return;
    setNow({ at: 'sending', order });
    setNow({ at: 'answered', outcome: await send(order) });
  };
  const busy = now.at === 'reviewing' || now.at === 'sending';
  return (
    <span data-bare="do">
      <button disabled={!ready || busy || !review} onClick={() => void ask()}>
        {words}
      </button>
      {review ? null : ' Sending is not connected yet.'}
      {now.at === 'refused' ? <span role="alert"> Refused, nothing went out: {now.words}</span> : null}
      {now.at === 'reviewed' || now.at === 'sending' ? (
        <span>
          {' '}
          {now.order.words}{' '}
          <button disabled={busy} onClick={() => void go(now.order)}>
            {now.at === 'sending' ? 'Sending…' : 'Send'}
          </button>{' '}
          <button disabled={busy} onClick={() => setNow({ at: 'idle' })}>
            Don't send
          </button>
        </span>
      ) : null}
      {now.at === 'answered' ? <span role="status"> {answerWords(now.outcome)}</span> : null}
    </span>
  );
}

function answerWords(outcome: Outcome): string {
  if (outcome.result === 'refused') return `Refused: ${outcome.words}`;
  if (outcome.result === 'unanswered') return `No answer yet, it may have gone out: ${outcome.words}`;
  const got = outcome.price === null ? outcome.filled : `${outcome.filled} at ${outcome.price}`;
  return `Accepted. Filled ${got}. ${outcome.protected ? 'The stop is in place.' : 'There is NO stop in place.'}`;
}

function AccountLine() {
  const account = useLive(reads.account);
  return (
    <section aria-label="Account">
      <h2>Trading account</h2>
      <Shown of={account} name="Account">
        {(one) => (
          <p>
            Equity <b data-bare="equity">{one.equity}</b>, free <span data-bare="free">{one.free}</span>, can leave{' '}
            <span data-bare="withdrawable">{one.unread?.includes('withdrawable') ? 'not known' : one.withdrawable}</span>, margin{' '}
            <span data-bare="margin">{one.marginUsed}</span>, open profit <span data-bare="profit">{one.openProfit}</span>, today{' '}
            <span data-bare="today">{one.today ? `${one.today.change} (${orUnknown(one.today.share)})` : 'not known'}</span>, on its way{' '}
            {one.moving ? `${one.moving.in} in, ${one.moving.out} out` : 'not known'}
          </p>
        )}
      </Shown>
    </section>
  );
}

function Table<T>({
  of,
  name,
  heads,
  none,
  row,
}: {
  of: Live<readonly T[]>;
  name: string;
  heads: string[];
  none: string;
  row: (one: T) => ReactNode;
}) {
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

const exitWords = (one: Position, exit: Exit | null) =>
  one.unread?.includes('exits') ? 'not known' : exit ? `${exit.trigger} (${orUnknown(exit.result)})` : 'none';

function Positions() {
  return (
    <Table
      of={reads.positions}
      name="Positions"
      none="You have no positions."
      heads={['Market', 'Side', 'Size', 'Entry', 'Mark', 'Value', 'Profit', 'Margin', 'Liquidation', 'Stop', 'Target', 'Paid', '']}
      row={(one) => (
        <tr key={`${one.market}:${one.side}`} data-bare={`position ${one.market}`}>
          <td>{one.market}</td>
          <td>
            {one.side} {one.leverage}x {one.marginMode}
          </td>
          <td>{one.size}</td>
          <td>{one.entry}</td>
          <td>{one.mark}</td>
          <td>{one.value}</td>
          <td>
            {one.profit} ({orUnknown(one.share)})
          </td>
          <td>{one.margin}</td>
          <td>{one.liquidation ?? (one.unread?.includes('liquidation') ? 'not known' : 'none')}</td>
          <td>{exitWords(one, one.stop)}</td>
          <td>{exitWords(one, one.target)}</td>
          <td>{one.paid ? `${one.paid.fees} fees, ${one.paid.funding} funding` : 'not known'}</td>
          <td>
            <Do draft={{ do: 'close', market: one.market, share: '1', kind: 'market' }} ready words="Close" />
          </td>
        </tr>
      )}
    />
  );
}

function Orders() {
  return (
    <Table
      of={reads.orders}
      name="Orders"
      none="You have no open orders."
      heads={['Market', 'Side', 'Kind', 'Size', 'Filled', 'Price', 'Trigger', 'Closes only', 'Placed', '']}
      row={(one) => (
        <tr key={one.id} data-bare={`order ${one.id}`}>
          <td>{one.market}</td>
          <td>{one.side}</td>
          <td>{one.kind}</td>
          <td>{one.size}</td>
          <td>{one.filled}</td>
          <td>{one.price ?? 'market'}</td>
          <td>{one.trigger ?? 'none'}</td>
          <td>{one.closesOnly ? 'yes' : 'no'}</td>
          <td>{one.undated ? 'not known' : time(one.at)}</td>
          <td>
            <Do draft={{ do: 'cancel', orders: [one.id] }} ready words="Cancel" />
          </td>
        </tr>
      )}
    />
  );
}

function Fills() {
  return (
    <Table
      of={reads.fills}
      name="Fills of the last seven days"
      none="Nothing was filled."
      heads={['At', 'Market', 'Side', 'Size', 'Price', 'Fee', 'Realised']}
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

function Holdings() {
  return (
    <Table
      of={reads.holdings}
      name="Coins in the trading account"
      none="There is nothing in it."
      heads={['Coin', 'Amount', 'Price', 'Value']}
      row={(one) => (
        <tr key={one.asset}>
          <td>{one.asset}</td>
          <td>{one.amount}</td>
          <td>{orUnknown(one.price)}</td>
          <td>{orUnknown(one.value)}</td>
        </tr>
      )}
    />
  );
}
