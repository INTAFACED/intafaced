/** Every fee there is, the same on both sizes. No figure is written here: each comes from whoever takes it, so a price that changes there changes here. */
import { useMemo, type JSX, type ReactNode } from 'react';
import { add, mul, places, sub } from '../../../base/dec.ts';
import { usd } from '../../../base/cents.ts';
import { ManualMark } from '../../../base/manual-mark.tsx';
import { NOT_YET, someRead } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Dec } from '../../../plug.ts';
import type { Fees, Rate } from '../../../plug/money.ts';
import type { FeesPart } from '../../../plug/rooms/fees.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { Why } from '../../columns/state.tsx';
import { sumIn } from '../../columns/outcome.ts';
import { END, movesOf, whoseRates } from '../../glass/cost-rows.ts';
import { percentOf } from '../family.tsx';
import './fees.css';

export interface FeesNow {
  readonly engine: FeesPart;
  /** A heading, as this size writes it. */
  readonly head: (words: string, mark?: ReactNode) => ReactNode;
}
const THOUSAND = '1000';
/** What a trade of this size costs, to its last digit and never with fewer than two. */
const onThousand = (share: Dec): string => {
  const a = mul(share, THOUSAND, 'half-up');
  return usd(a, { places: Math.max(2, places(a)) });
};
export interface Order {
  readonly name: 'Taker' | 'Maker' | 'Post only';
  readonly rate: Rate;
}
/** The orders of one kind of market that cost something else. */
export function ordersOf(one: Fees['trading'][number], postOnly: Dec | undefined): readonly Order[] {
  return [
    { name: 'Taker', rate: one.now },
    { name: 'Maker', rate: one.waits },
    // Only futures have it, and `postOnly` is how much less of our part such an order pays.
    ...(postOnly && one.name === 'Futures'
      ? [{ name: 'Post only' as const, rate: { exchange: one.waits.exchange, ours: sub(one.waits.ours, postOnly) } }]
      : []),
  ];
}
const Cells = ({ exchange, ours }: Rate): JSX.Element => (
  <>
    <td>{percentOf(exchange)}</td>
    <td>{percentOf(ours)}</td>
    <td>{percentOf(add(exchange, ours))}</td>
    <td className="fe-wide">{onThousand(add(exchange, ours))}</td>
  </>
);

export function Trading({ head }: FeesNow): JSX.Element {
  const plug = usePlug(),
    fees = useKnown(plug.money?.fees),
    market = useKnown(plug.markets),
    // All futures together: their rows share a name, and only the markets beside it tell them apart.
    rows = useMemo(() => (fees?.trading ?? []).toSorted((a, b) => Number(b.name === 'Futures') - Number(a.name === 'Futures')), [fees]),
    whose = useMemo(() => whoseRates(rows, new Map(market?.map((m) => [m.id, m]))), [rows, market]);
  return (
    <>
      {head('Trading', <ManualMark page="fees" what="a fee" />)}
      {fees ? (
        <table className="fe-table">
          <thead>
            <tr>
              <th scope="col">Order</th>
              <th scope="col">Exchange</th>
              <th scope="col">INTAFACED</th>
              <th scope="col">You pay</th>
              <th scope="col" className="fe-wide">
                On {usd(THOUSAND, { places: 0 })}
              </th>
            </tr>
          </thead>
          {rows.map((one, i) => (
            <tbody key={`${one.name} ${one.markets[0] ?? ''}`}>
              <tr className="fe-kind">
                <th scope="rowgroup" colSpan={5}>
                  {one.name}
                  {whose[i] ? <small title={whose[i].all.join(', ')}>{whose[i].said}</small> : null}
                </th>
              </tr>
              {ordersOf(one, fees.postOnly).map(({ name, rate }) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <Cells {...rate} />
                </tr>
              ))}
            </tbody>
          ))}
          {fees.next ? (
            <tbody>
              <tr className="fe-kind">
                <th scope="rowgroup" colSpan={5}>
                  Futures, from {cash(fees.next.volume).split('.')[0]} in 14 days
                  {fees.volume ? <small>You: {cash(fees.volume)}</small> : null}
                </th>
              </tr>
              <tr>
                <th scope="row">Taker</th>
                <Cells {...fees.next.now} />
              </tr>
              <tr>
                <th scope="row">Maker</th>
                <Cells {...fees.next.waits} />
              </tr>
            </tbody>
          ) : null}
        </table>
      ) : (
        <Why what="The trading fees" of={[plug.money?.fees]} className="rk-note" />
      )}
      <p className="rk-note">
        Taken from the size of the trade, each time an order fills. Funding isn’t a fee: traders pay it to each other every hour.
      </p>
    </>
  );
}

const Line = ({ name, more, children }: { name: string; more?: string | undefined; children: ReactNode }): JSX.Element => (
  <div>
    <dt>
      {name}
      {more ? <small>{more}</small> : null}
    </dt>
    <dd>{children}</dd>
  </div>
);

/** An order that trades out of their own wallet. Without its service there is none, and no fee of it. */
export function FromWallet({ head }: FeesNow): JSX.Element | null {
  const { fromWallet } = usePlug(),
    here = useLive(fromWallet?.here ?? NOT_YET),
    now = useKnown(fromWallet?.now);
  // Only once it is known that it doesn't run here: until then it is being read.
  if (!fromWallet || ('value' in here && !here.value)) return null;
  return (
    <>
      {head('From your own wallet')}
      {now ? (
        <dl className="fe-list">
          <Line name="INTAFACED" more={`${onThousand(now.fee)} on ${usd(THOUSAND, { places: 0 })}`}>
            {percentOf(now.fee)}
          </Line>
          <Line name="Network" more="For a permission, a repeated buy or a stop">
            Shown before you sign
          </Line>
        </dl>
      ) : (
        <Why what="The fee from your wallet" of={[fromWallet.now]} className="rk-note" />
      )}
    </>
  );
}

/** What a group's leader gets is a part of our fee. In a group of their own stands what was agreed there. */
export function Leader({ engine, head }: FeesNow): JSX.Element | null {
  const usual = useKnown(engine.leadersPart),
    mine = useKnown(engine.mine);
  // Nobody has set it, so there are no groups here.
  if (usual === null && 'value' in engine.leadersPart.read()) return null;
  return (
    <>
      {head('Trading group')}
      {mine ? (
        <dl className="fe-list">
          <Line name={mine.name} more="A trade that fills at once">
            {percentOf(add(mine.cost.exchange, mine.cost.leader, mine.cost.ours))}
          </Line>
          <Line name="Exchange">{percentOf(mine.cost.exchange)}</Line>
          <Line name="Leader">{percentOf(mine.cost.leader)}</Line>
          <Line name="INTAFACED">{percentOf(mine.cost.ours)}</Line>
        </dl>
      ) : null}
      {usual ? (
        <dl className="fe-list">
          <Line name="Leader’s usual part" more="Of INTAFACED’s fee on a member’s trade. Some leaders agreed another one.">
            {percentOf(usual)}
          </Line>
          <Line name="Members">No extra fee</Line>
        </dl>
      ) : (
        <Why what="A leader’s part" of={[engine.leadersPart]} className="rk-note" />
      )}
    </>
  );
}

export function Moving({ head }: FeesNow): JSX.Element {
  const { money } = usePlug(),
    ways = useKnown(money?.ways),
    leaving = useKnown(money?.fees)?.leaving,
    moves = movesOf(ways ?? []);
  return (
    <>
      {head('Deposit, withdraw and move')}
      {moves.length ? (
        <dl className="fe-list">
          {moves.map((one) => (
            <Line key={one.id} name={one.name} more={[one.network, one.takes].filter(Boolean).join(', ')}>
              {one.fee}
            </Line>
          ))}
        </dl>
      ) : leaving && !ways ? (
        <dl className="fe-list">
          <Line name={`${END.trading} to ${END.wallet!.toLowerCase()}`}>{sumIn('USDC', leaving)}</Line>
          <Line name="Every other way">Shown in your account</Line>
        </dl>
      ) : (
        <Why what="What moving costs" of={[money?.ways]} none="Nothing can be moved right now." className="rk-note" />
      )}
      {moves.some((one) => one.byNetwork) ? (
        <p className="rk-note">The network’s fee goes to the network and changes all the time. You see it before you confirm.</p>
      ) : null}
    </>
  );
}

/** Where we take nothing. A row stands only where its part of the app runs. */
const FREE: readonly (readonly [room: string, name: string, says: string])[] = [
  ['pay', 'Paying a person', 'No fee'],
  ['get-paid', 'Payment links, invoices and memberships', 'No fee'],
  ['savings', 'Into and out of savings', 'No fee'],
  ['borrow', 'Borrowing', 'Interest, shown in Borrow'],
];
export function Rest({ head }: FeesNow): JSX.Element | null {
  const rooms = someRead(useLive(usePlug().more?.rooms ?? NOT_YET)),
    rows = FREE.filter(([room]) => rooms.some(({ name }) => name === room));
  return rows.length ? (
    <>
      {head('Everything else')}
      <dl className="fe-list">
        {rows.map(([room, name, says]) => (
          <Line key={room} name={name}>
            {says}
          </Line>
        ))}
      </dl>
    </>
  ) : null;
}
