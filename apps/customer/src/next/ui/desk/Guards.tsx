/** One press that sets a stop on several open trades: what each of them would lose, and what became of each. */
import { useEffect, useRef } from 'react';
import { dollars } from '../../base/dollars';
import { ENTER } from '../../base/keys';
import { cmp } from '../../base/dec';
import type { Known, Outcome, Position, Preview, Told } from '../../plug';
import { base, cash, Icon, Pair, price, tone } from './core';
import { coverage } from './protection';

type List = NonNullable<Preview['guards']>;
type Accepted = Extract<Outcome, { result: 'accepted' }>;
type Part = NonNullable<Accepted['parts']>[number];

/** Each trade with its new stop, and the one it had. The sum stands in the sentence above. */
export function Guards({ list }: { list: List }) {
  return (
    <>
      {list.map((g) => (
        <Pair key={g.market} name={`${base(g.market)} ${g.side} · ${g.was ? `${price(g.was)} → ` : ''}${price(g.stop)}`}>
          {g.makes === null ? 'Unknown' : <span className={tone(g.makes)}>{cash(g.makes, true)}</span>}
        </Pair>
      ))}
    </>
  );
}
/** What became of each, by itself: "2 stops set" is never said while one of them isn't there. */
export function Guarded({
  out,
  list,
  endOf,
  positions,
  close,
}: {
  out: Accepted;
  list: List;
  /** What became of a part that had no answer, by the name of its own press. */ endOf?: (part: Part) => Told | undefined;
  positions?: Known<readonly Position[]>;
  close: () => void;
}) {
  const parts = out.parts ?? [],
    markets = [...new Set(parts.map((p) => p.market))],
    /** That the exchange took it says nothing about now. So it is only set once the account, read after that answer, shows exactly this stop. */
    came = (part: Part) => {
      const end = endOf?.(part),
        g = list.find((one) => one.market === part.market),
        pos =
          end?.reached && positions?.is === 'known' && positions.at > end.at && positions.value.find((one) => one.market === part.market),
        now = pos && g?.side === pos.side ? coverage(pos) : null,
        // An old one that still rests beside it is part of that answer, and stays said.
        alone = pos && g && !pos.guards?.some((one) => one.kind === 'stop' && one.state === 'armed' && cmp(one.trigger, g.stop) !== 0);
      return !!alone && !!now?.full && !!now.trigger && cmp(now.trigger, g.stop) === 0;
    },
    stands = (market: string) => parts.every((p) => p.market !== market || p.state === 'done' || came(p)),
    set = markets.filter(stands).length,
    all = set === markets.length && set > 0,
    go = useRef(close);
  go.current = close;
  useEffect(() => {
    if (!all) return;
    const t = setTimeout(() => go.current(), 2600);
    return () => clearTimeout(t);
  }, [all]);
  const allLong = list.length > 0 && list.every((g) => g.side === 'long'),
    allShort = list.length > 0 && list.every((g) => g.side === 'short'),
    sg = allLong ? 'auto-sell' : allShort ? 'auto-close' : 'auto-exit',
    pl = allLong ? 'auto-sells' : allShort ? 'auto-closes' : 'auto-exits';
  return (
    <div className="receipt" role={all ? 'status' : 'alert'}>
      {all && <Icon name="check" size={22} />}
      <h2>{all ? `${set} ${set === 1 ? sg : pl} set` : `${set} of ${markets.length} ${pl} set`}</h2>
      <div className="facts">
        {[...markets]
          .sort((a, b) => +stands(a) - +stands(b))
          .map((market) => {
            const g = list.find((one) => one.market === market);
            return stands(market) ? (
              <Pair key={market} name={g ? `${base(market)} ${g.side}` : base(market)}>
                {g ? <span className="pos">{price(g.stop)} · Set</span> : 'Set'}
              </Pair>
            ) : (
              parts
                .filter((p) => p.market === market && p.state !== 'done' && !came(p))
                .map((p, i) => (
                  <p key={market + i} className="warn">
                    {dollars(endOf?.(p)?.words ?? p.words)}
                  </p>
                ))
            );
          })}
      </div>
      <div className="confirmFoot">
        <span />
        <button className="primary" autoFocus onClick={close}>
          Done <kbd>{ENTER}</kbd>
        </button>
      </div>
    </div>
  );
}
