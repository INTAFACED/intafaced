/** The line over the positions in the moment a trade closes: what we said, and what it was. */
import { useEffect, useEffectEvent } from 'react';
import type { Trade } from '../../../plug';
import type { Line } from '../../../plug/lines';
import { add } from '../../../base/dec';
import { AGAIN, useAgainWith } from '../../../base/again';
import { base, cash, useFeed, usePlug, useShell, useStored, val } from '../core';
import { runDeskLinePress } from '../one-line';
import { OneLineAfter, Strip } from './Line';
import { nothing } from './memory';
import { Note } from './Note';
import { PayMyself } from './PayMyself';
import { Picture } from './Picture';
import { useKept } from './receipt';
import { SaidWas, usePlayed } from './SaidWas';

/** A closed trade is news for this long; after that it is history. */
const NEWS = 15 * 60_000;
export function LastTrade({
  open,
  win = null,
  sold = null,
  since,
}: {
  open: (kind: string) => void;
  win?: Line | null;
  sold?: Line | null;
  /** What closed after this is news. */ since: number;
}) {
  const p = usePlug(),
    play = usePlayed(),
    trades = val(useFeed<readonly Trade[] | null>(p.trades ?? nothing)),
    positions = val(useFeed(p.positions));
  const [read, forget] = useStored('trade-read', ''),
    [told, tell] = useStored('trade-told', '');
  const shell = useShell(),
    { popup } = shell,
    { kept, words, keep } = useKept();
  const last = trades?.[0],
    fresh = !!last && last.closedAt >= since,
    again = useAgainWith(p, last, () => shell.go('replay'));
  // What this line said once it says again after a reload.
  const said = useEffectEvent((id: string) => tell(id)),
    news = fresh ? last.id : null;
  useEffect(() => {
    if (news) said(news);
  }, [news]);
  if (!last || (!fresh && last.id !== told) || last.id === read || Date.now() - last.closedAt > NEWS)
    return kept ? (
      <Strip
        done={() => {
          keep(null);
          if (win) p.lines?.ignore(win);
        }}
        label="Last trade"
      >
        <button onClick={() => popup({ receipt: kept })}>
          <b>{words}</b>
          <span className="muted">Receipt</span>
        </button>
        {win && win.button && (
          <button type="button" onClick={() => runDeskLinePress(win, p, shell, positions)}>
            {win.button}
          </button>
        )}
      </Strip>
    ) : win || sold ? (
      <OneLineAfter line={(win ?? sold)!} />
    ) : null;
  // Closed with one press: they belong together.
  const beside = trades.filter((t) => t !== last && last.closedAt - t.closedAt < 3_000 && t.closedAt >= since),
    also = beside.length;
  return (
    <Strip
      done={() => {
        forget(last.id);
        if (kept) keep(null);
        if (win) p.lines?.ignore(win);
      }}
      label="Last trade"
    >
      <button onClick={() => play(last)}>
        <b>
          {base(last.market)} {last.side}
        </b>
        <SaidWas trade={last} />
      </button>
      <Picture trade={last} />
      {/* While they still know why. Of several closed with one press each has its own, in History. */}
      {also === 0 && <Note of={last} />}
      {/* The sum stands before what it can pay: beside one trade's own result another amount would read as a mistake. */}
      {also > 0 && (
        <button className="muted" onClick={() => open('history')}>
          {also} more, {cash(add('0', last.result, ...beside.map((t) => t.result)), true)} in all
        </button>
      )}
      {/* One offer for one win: "Pay myself" goes before the day's "Move". */}
      <PayMyself
        of={[last, ...beside]}
        as="word"
        or={
          win?.button && (
            <button type="button" onClick={() => runDeskLinePress(win, p, shell, positions)}>
              {win.button}
            </button>
          )
        }
      />
      {again && (
        <button type="button" onClick={again}>
          {AGAIN}
        </button>
      )}
      {kept && (
        <button className="muted" onClick={() => popup({ receipt: kept })}>
          Receipt
        </button>
      )}
    </Strip>
  );
}
