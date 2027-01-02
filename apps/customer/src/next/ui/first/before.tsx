/**
 * What the account was worth before now, or what stands in for it. The place of the line is kept from the start, so nothing jumps when it comes.
 * How much of this shows depends on the height of the place (`before.css`): a laptop has room for one of them, a tall screen for both.
 */
import { madeInCents } from '../../base/total.ts';
import { wholeOf } from '../../base/aside.ts';
import { abs, add } from '../../base/dec.ts';
import type { Position } from '../../plug.ts';
import type { Found } from '../../plug/copy.ts';
import { gets } from '../columns/cents.ts';
import { usePlug } from '../columns/kit.tsx';
import { cash, tone } from '../columns/figure.ts';
import { baseOf } from '../columns/trail.ts';
import { dollars } from '../sheet/figures.ts';
import { useReading } from './reading.tsx';
import { Past } from './history.tsx';

type History = NonNullable<Found['history']>;
/** So many trades still have a line each where they stand in for the history. */
const EACH = 10;

export function Before(is: { record: History | null; note: string; coming: boolean; phone: boolean }) {
  const { record, note, coming, phone } = is;
  const { ranked } = useReading()!;
  if (phone || !ranked.length) return record ? <Past history={record} /> : <Exposure phone={phone} note={note} />;
  // It never comes: the open trades take the place, one by one where there is room.
  if (!record && !coming)
    return (
      <div className="ft-before ft-alone">
        <Sides note={note} />
        <Each note={note} />
      </div>
    );
  return (
    <div className={record ? 'ft-before ft-has' : 'ft-before'}>
      <Sides note={note} />
      {record ? <Past history={record} /> : <Awaited note={note} />}
    </div>
  );
}

const valueOf = (trades: readonly Position[]) => add(...trades.map((t) => abs(t.value)));
const marginOf = (trades: readonly Position[]) => add(...trades.map((t) => t.margin));
const resultOf = (trades: readonly Position[]) => add(...trades.map(madeInCents));

function Row({ name, about, trades }: { name: string; about: string; trades: readonly Position[] }) {
  const result = resultOf(trades);
  return (
    <div>
      <span>
        <b>{name}</b> <span className="ft-caption">{about}</span>
      </span>
      <b>{cash(valueOf(trades))}</b>
      <span>{cash(marginOf(trades))}</span>
      <span className={tone(result)}>{cash(result, true)}</span>
    </div>
  );
}
const Heads = () => (
  <div className="ft-caption">
    <span>Open positions</span>
    <span>Size</span>
    <span>Margin</span>
    <span>Unrealized PnL</span>
  </div>
);
/** `note`: about the line that isn't there. Where the line has its own place, it says so there, and this is only the sum. */
function Sum({ note }: { note: string }) {
  const { account, ranked } = useReading()!;
  return (
    <div className="ft-caption">
      <span>
        <span className="ft-says">{note}</span>
        <span className="ft-sum">Total</span>
      </span>
      <span>{cash(valueOf(ranked.map((r) => r.trade)))}</span>
      <span>{cash(account && wholeOf(account).marginUsed)}</span>
      <span className={tone(account?.openProfit)}>{cash(account?.openProfit, true)}</span>
    </div>
  );
}
/** All that is long in one line, and all that is short in another. */
function Sides({ note }: { note: string }) {
  const { ranked } = useReading()!;
  const plug = usePlug();
  return (
    <div className="ft-exposure ft-sides">
      <Heads />
      {(['long', 'short'] as const).map((side) => {
        const trades = ranked.flatMap(({ trade }) => (trade.side === side ? [trade] : []));
        return (
          <Row
            key={side}
            name={side === 'long' ? 'Long' : 'Short'}
            about={trades.map((t) => baseOf(plug, t.market)).join(', ')}
            trades={trades}
          />
        );
      })}
      <Sum note={note} />
    </div>
  );
}
/** Every trade in a line of its own. */
function Each({ note }: { note: string }) {
  const { ranked } = useReading()!;
  const plug = usePlug(),
    all = ranked.map((r) => r.trade),
    rest = all.length > EACH ? all.slice(EACH - 1) : [],
    shown = rest.length ? all.slice(0, EACH - 1) : all;
  return (
    <div className="ft-exposure ft-sides ft-each">
      <Heads />
      {shown.map((t) => (
        <Row key={t.market} name={baseOf(plug, t.market)} about={`${t.side === 'long' ? 'Long' : 'Short'} ${t.leverage}×`} trades={[t]} />
      ))}
      {rest.length ? <Row name={`${rest.length} more`} about="" trades={rest} /> : null}
      <Sum note={note} />
    </div>
  );
}
/** The place of the line while it is read: its size and its grid, and not a figure in it. */
function Awaited({ note }: { note: string }) {
  const { account } = useReading()!;
  // As wide as the figures that come, and never to be read.
  const wide = dollars(account?.everything ?? '0', 0);
  return (
    <div className="ft-past ft-awaited">
      <div className="ft-record">
        <div className="ft-values" aria-hidden="true">
          <span>{wide}</span>
        </div>
        <div className="ft-samples">
          <div className="ft-when">
            <span>{note}</span>
          </div>
          <div className="ft-bend">
            <svg viewBox="0 0 1000 170" preserveAspectRatio="none" aria-hidden="true">
              {[13, 49, 85, 121, 157].map((t) => (
                <path key={t} d={'M0 ' + t + 'H1000'} stroke="var(--hair)" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
              ))}
            </svg>
          </div>
          <div className="ft-axis" />
        </div>
      </div>
    </div>
  );
}

/** On the phone, and for an account without an open trade. */
function Exposure({ phone, note }: { phone: boolean; note: string }) {
  const { account, ranked } = useReading()!;
  const of = (side: 'long' | 'short') => ranked.flatMap(({ trade }) => (trade.side === side ? [trade] : []));
  const rows =
    phone && ranked.length
      ? (['long', 'short'] as const).map((side) => ({
          name: side === 'long' ? 'Long' : 'Short',
          value: valueOf(of(side)),
          result: resultOf(of(side)),
        }))
      : [
          { name: 'Trading equity', value: account && wholeOf(account).equity, result: null },
          { name: 'Free margin', value: account && wholeOf(account).free, result: null, free: true },
        ];
  return (
    <div className="ft-exposure">
      <div className="ft-caption">{ranked.length ? 'Position size · Unrealized PnL' : 'Trading account'}</div>
      {rows.map(({ name, value, result, ...more }) => (
        <div key={name}>
          <span>{name}</span>
          <b>{'free' in more ? gets(value) : cash(value)}</b>
          {result !== null ? <span className={tone(result)}>{cash(result, true)}</span> : null}
        </div>
      ))}
      <div className="ft-caption">{note}</div>
    </div>
  );
}
