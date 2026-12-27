/**
 * A public account that somebody borrowed, on the desk. One line says whose it isn't, what is live and what was read when, and leads out of it. The
 * question they asked on Home goes on here, about the same trade and the same percent (`Plug.borrowed`), and its answer is the same sum.
 */
import { useEffect, useEffectEvent, useMemo } from 'react';
import { accountWord } from '../../../base/borrowed';
import { abs, cmp } from '../../../base/dec';
import { still } from '../../../base/known';
import { byLoss, distanceAsked, moveOf, percentAsked } from '../../../base/trade-risk';
import { hour } from '../../columns/kit.tsx';
import { Percent } from '../../first/percent.tsx';
import type { Dec, Live, Market, Position } from '../../../plug';
import type { Asked } from '../../../plug/copy';
import { cash, time, tone, useFeed, usePlug, useShell, val } from '../core';
import { useLook } from '../look-up';
import { useOwnView } from './OwnTrades';
import './borrowed.css';

const FIRST: Asked = { market: null, move: null, all: false };
const NOTHING_ASKED: Live<Asked> = still<Asked>({ is: 'known', value: FIRST, at: 0 });
function useAsked(): [Asked, (part: Partial<Asked>) => void] {
  const asked = usePlug().borrowed?.asked,
    now = val(useFeed(asked ?? NOTHING_ASKED)) ?? FIRST;
  return [now, (part) => asked?.set({ ...now, ...part })];
}

/** In the bar, so that it stands there in every layout. */
export function LookOnly() {
  return useOwnView() ? <OwnBar /> : <LookOnlyBar />;
}
/** Their own address, read without a wallet: when it was read, and from where. The button beside it says whose it is. */
function OwnBar() {
  const { at, address } = usePlug().borrowed!;
  return (
    <span className="ownBar" title={`${address}\nRead from Hyperliquid at ${time(at)}. Prices are live.`}>
      Read {time(at)}
    </span>
  );
}
function LookOnlyBar() {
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

/** "If ETH falls 5%, this trade loses $2,140.18", for the trade in front. */
export function IfItMoves({ m, trade }: { m: Market; trade: Position }) {
  const p = usePlug(),
    [{ move }, ask] = useAsked(),
    distance = distanceAsked(move, trade),
    up = distance > 0 || (distance === 0 && trade.side === 'short');
  const { change, joins, ends } = moveOf(p.whatIf, trade, distance);
  const direction = change === null ? 0 : cmp(change, '0');
  return (
    <div className="ifMoves">
      <p>
        If {m.base}{' '}
        <button type="button" title="Turn it around" onClick={() => ask({ move: distance === 0 ? (up ? -5 : 5) : -distance })}>
          {up ? 'rises' : 'falls'}
        </button>{' '}
        <Percent label="Price change in percent" value={Math.abs(distance)} change={(n) => ask({ move: up ? n : -n })} />{' '}
        {change === null ? (
          'the result is unknown.'
        ) : (
          <>
            this trade {direction < 0 ? 'loses' : direction > 0 ? 'gains' : 'stays at'} <b className={tone(change)}>{cash(abs(change))}</b>
          </>
        )}
      </p>
      <small>
        From now, before fees
        {ends && ends !== 'liquidation' ? ` · ends at its ${ends}` : ''}
        {joins ? ` · ${joins} waiting ${joins === 1 ? 'order fills' : 'orders fill'} on the way` : ''}
      </small>
      {ends === 'liquidation' ? <small className="warn">It is closed by force on the way. The exchange may keep more.</small> : null}
    </div>
  );
}
