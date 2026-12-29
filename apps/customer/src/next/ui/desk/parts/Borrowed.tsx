/**
 * A public account that somebody borrowed, on the desk. One line says whose it isn't, what is live and what was read when, and leads out of it. The
 * question they asked on Home goes on here, about the same trade and the same percent (`Plug.borrowed`), and its answer is the same sum.
 */
import { useEffect, useEffectEvent, useMemo } from 'react';
import { accountWord } from '../../../base/borrowed';
import { still } from '../../../base/known';
import { byLoss, percentAsked } from '../../../base/trade-risk';
import { hour } from '../../columns/kit.tsx';
import { later, Waits } from '../../columns/later.tsx';
import type { Dec, Live, Market, Position } from '../../../plug';
import type { Asked } from '../../../plug/copy';
import { useFeed, usePlug, useShell, val } from '../core';
import { useLook } from '../look-up';
import './borrowed.css';

const FIRST: Asked = { market: null, move: null, all: false };
const NOTHING_ASKED: Live<Asked> = still<Asked>({ is: 'known', value: FIRST, at: 0 });
export function useAsked(): [Asked, (part: Partial<Asked>) => void] {
  const asked = usePlug().borrowed?.asked,
    now = val(useFeed(asked ?? NOTHING_ASKED)) ?? FIRST;
  return [now, (part) => asked?.set({ ...now, ...part })];
}

/** In the bar, so that it stands there in every layout. */
export function LookOnly() {
  const p = usePlug(),
    { market } = useShell(),
    { look, busy, message } = useLook(),
    positions = useFeed(p.positions),
    [asked, ask] = useAsked();
  // The trade on the glass is the one they ask about, here and on Home.
  const holds = val(positions)?.some((r) => r.market === market) ?? false;
  const choose = useEffectEvent((next: string) => {
    if (asked.market !== next) ask({ market: next });
  });
  // Only a step to another market chooses. What Home asks meanwhile stays as it is.
  useEffect(() => {
    if (holds) choose(market);
  }, [holds, market]);
  const { borrowed } = p;
  if (!borrowed) return null;
  const { address, at } = borrowed;
  const priced = positions.is === 'known' || positions.is === 'old' ? positions : null;
  const says =
    priced && priced.at > at
      ? `${priced.is === 'known' ? 'Prices live' : `Prices of ${hour(priced.at)}`}, trades and orders read ${hour(at)}`
      : `Read ${hour(at)}`;
  return (
    <span className="lookOnly" title={(address ? `${address}\n` : '') + `${accountWord(address)}. You can look, not trade.\n${says}`}>
      {message ? <span role="alert">{message}</span> : null}
      <b>
        {accountWord(address)}
        {address ? ` ${address.slice(0, 6)}…${address.slice(-4)}` : ''}
      </b>
      <span>Look only</span>
      <span className="lookRead">{says}</span>
      <span className="lookShort">Read {hour(at)}</span>
      <button disabled={busy} aria-label="Leave this account" onClick={() => void look(null)}>
        Leave
      </button>
    </span>
  );
}

/** What each trade makes if its own price moves against it, for its row. Null: this isn't a borrowed account. */
export function useAgainst(positions: readonly Position[] | undefined): { percent: number; of: ReadonlyMap<string, Dec | null> } | null {
  const p = usePlug(),
    [{ move }] = useAsked(),
    percent = percentAsked(move),
    on = !!p.borrowed;
  return useMemo(
    () =>
      on ? { percent, of: new Map(byLoss(p.whatIf, positions ?? [], percent).map(({ trade, change }) => [trade.market, change])) } : null,
    [on, p, positions, percent],
  );
}

const Moves = later<{ m: Market; trade: Position }>(() => import('./IfItMoves').then((it) => it.IfItMoves));
/** What the trade in front would make at another price. Only a borrowed account has this line, so it comes with one, and its place is kept until then. */
export function IfItMoves(is: { m: Market; trade: Position }) {
  const way = Moves.useWay(true);
  if (way.is) return <way.is {...is} />;
  return (
    <div className="ifMoves">
      {way.failed ? (
        <Waits way={way} />
      ) : (
        <>
          <p>If {is.m.base} moves…</p>
          <small>From now, before fees</small>
        </>
      )}
    </div>
  );
}
