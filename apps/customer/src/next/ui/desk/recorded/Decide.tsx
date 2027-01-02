/** Stands under the position of the recorded hour, in the place of the button that led here. Four choices, side by side and none of them advised. */
import { useEffect, useId, useState, type ReactNode } from 'react';
import { cmp, isDec, isZero, mul, add, sub } from '../../../base/dec';
import type { Market, Position } from '../../../plug';
import type { ReplayDecision } from '../../../plug/replay';
import { cash, costs, price, tone, units, useFeed, useMarket, usePlug, val } from '../core';
import { useNumber } from '../../columns/number';
import { useRecorded, type RecordedDesk } from './now';
import { firstStop, roundUp } from './steps';

function Choice({
  name,
  busy,
  off,
  chosen,
  take,
  facts,
  children,
}: {
  name: string;
  busy: boolean;
  off?: boolean;
  chosen: boolean;
  take: () => void;
  facts: readonly (readonly [string, ReactNode])[];
  children?: ReactNode;
}) {
  const said = useId();
  return (
    <div className="choice" data-chosen={chosen || undefined}>
      <div className="choiceHead">
        <button type="button" disabled={busy || off} aria-describedby={said} onClick={take}>
          {name}
        </button>
        {children}
      </div>
      <dl id={said}>
        {facts.map(([word, value]) => (
          <div key={word}>
            <dt>{word}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
function Four({ r, m, now }: { r: Position; m: Market; now: RecordedDesk }) {
  const p = usePlug(),
    [last, choose] = useState<'close' | 'stop' | 'flip' | 'none' | null>(null),
    [fault, tell] = useState(''),
    [typing, type] = useState(false);
  const stop = now.stop ?? '',
    // The price of then tells 58.068 from 58,068.
    typed = useNumber(stop, now.askStop, { counts: { near: r.mark } }),
    valid = isDec(stop) && cmp(stop, '0') > 0,
    closes = p.preview({ do: 'close', market: r.market, share: '1', kind: 'market' }),
    turns = p.preview({ do: 'flip', market: r.market }),
    guards = valid ? p.preview({ do: 'protect', market: r.market, stop, target: 'keep' }) : null,
    wrong = guards?.problems.find((x) => x.weight === 'stops')?.words,
    exit = r.side === 'long' ? 'Sells' : 'Buys';
  const step = roundUp(
    r.liquidation === null
      ? '1'
      : mul(sub(r.side === 'long' ? r.mark : r.liquidation, r.side === 'long' ? r.liquidation : r.mark), '0.1', 'ceil'),
    m.priceStep(r.mark),
  );
  const run = (kind: NonNullable<typeof last>, decision: ReplayDecision): void => {
    choose(kind);
    tell('');
    void now.decide(decision).then((it) => {
      if (!it.ok) tell(it.words);
    });
  };
  const nudge = (by: 1 | -1): void => {
    if (valid) now.askStop(by > 0 ? add(stop, step) : sub(stop, step));
  };
  return (
    <div className="decide" tabIndex={-1} role="group" aria-label="What do you do?" aria-busy={now.running}>
      <div className="decideWords">
        <h3>What do you do?</h3>
        <small>Recorded prices. Your own money is not in it.</small>
        <small role="alert" className="warn">
          {fault}
        </small>
        <small role="status">{now.running ? 'Running the ten minutes…' : ''}</small>
      </div>
      <Choice
        name="Close"
        busy={now.running}
        chosen={last === 'close'}
        take={() => run('close', { kind: 'close', symbol: r.market, share: '1', orderType: 'market', price: null })}
        facts={[
          [`${exit} ${units(r.size)} ${m.base}`, `at ${price(closes.price, m)}`],
          ['Result with fee', <b className={tone(closes.earns?.amount)}>{cash(closes.earns?.amount, true)}</b>],
          ['Fee', costs(closes.fee)],
        ]}
      />
      <Choice
        name="Set a stop"
        busy={now.running}
        off={!valid || !!wrong}
        chosen={last === 'stop'}
        take={() =>
          run('stop', { kind: 'protect', symbol: r.market, stopAction: 'set', stopPrice: stop, targetAction: 'keep', targetPrice: null })
        }
        facts={
          wrong
            ? [[wrong, '']]
            : [
                [`${exit} ${units(r.size)} ${m.base}`, valid ? `at ${price(stop, m)}` : 'at a price'],
                ['Result there with fee', <b className={tone(guards?.ifStop)}>{cash(guards?.ifStop, true)}</b>],
                ['A jump past it', 'fills worse'],
              ]
        }
      >
        <span className="stopPick">
          <button type="button" aria-label="Lower the stop" disabled={now.running || !valid} onClick={() => nudge(-1)}>
            −
          </button>
          <input
            aria-label="Stop price"
            inputMode="decimal"
            autoComplete="off"
            value={valid && !typing ? price(stop, m) : typed.value}
            disabled={now.running}
            onFocus={() => type(true)}
            onBlur={() => {
              type(false);
              typed.left();
            }}
            onChange={typed.onChange}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
              e.preventDefault();
              nudge(e.key === 'ArrowUp' ? 1 : -1);
            }}
          />
          <button type="button" aria-label="Raise the stop" disabled={now.running || !valid} onClick={() => nudge(1)}>
            +
          </button>
        </span>
      </Choice>
      <Choice
        name="Reverse"
        busy={now.running}
        chosen={last === 'flip'}
        take={() => run('flip', { kind: 'flip', symbol: r.market })}
        facts={[
          [`${exit} ${units(turns.size)} ${m.base}`, `at ${price(turns.price, m)}`],
          ['Then you hold', `${units(r.size)} ${r.side === 'long' ? 'short' : 'long'}`],
          ['Fee', costs(turns.fee)],
        ]}
      />
      <Choice
        name="Do nothing"
        busy={now.running}
        chosen={last === 'none'}
        take={() => run('none', null)}
        facts={[
          ['Keeps', `${units(r.size)} ${m.base}`],
          ['Liquidation', r.liquidation === null ? 'None' : price(r.liquidation, m)],
          ['Unrealized PnL now', <b className={tone(r.profit)}>{cash(r.profit, true)}</b>],
        ]}
      />
    </div>
  );
}
export function Decide() {
  const now = useRecorded(),
    list = val(useFeed(usePlug().positions)),
    r = list?.find((x) => x.market === now?.scenario.primaryMarket) ?? list?.[0],
    m = useMarket(r?.market ?? '');
  const ask = now?.askStop,
    none = now?.stop === null;
  useEffect(() => {
    if (!r || !m || !ask || !none) return;
    const at = firstStop(r, m.priceStep(r.mark));
    if (at) ask(at);
  }, [r, m, ask, none]);
  return now && r && m && !isZero(r.size) ? <Four r={r} m={m} now={now} /> : null;
}
