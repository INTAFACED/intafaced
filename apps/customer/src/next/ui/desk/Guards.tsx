/** One press that sets a stop on several open trades: what each of them would lose, and what became of each. */
import { MIXED_STOP, stopNoun } from '../../base/stop-words';
import { useEffect, useRef } from 'react';
import { dollars } from '../../base/dollars';
import { ENTER } from '../../base/keys';
import type { Outcome, Preview } from '../../plug';
import { base, cash, Icon, Pair, price, tone } from './core';

type List = NonNullable<Preview['guards']>;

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
export function Guarded({ out, list, close }: { out: Extract<Outcome, { result: 'accepted' }>; list: List; close: () => void }) {
  const parts = out.parts ?? [],
    markets = [...new Set(parts.map((p) => p.market))],
    stands = (market: string) => parts.every((p) => p.market !== market || p.state === 'done'),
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
    sg = allLong ? stopNoun('long') : allShort ? stopNoun('short') : MIXED_STOP,
    pl = allLong ? `${stopNoun('long')}s` : allShort ? `${stopNoun('short')}s` : `${MIXED_STOP}s`;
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
                .filter((p) => p.market === market && p.state !== 'done')
                .map((p, i) => (
                  <p key={market + i} className="warn">
                    {dollars(p.words)}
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
