/** The line of a borrowed public account: whose it isn't, what is live and what was read when, and the way out of it. Only its own visitors load it. */
import { useEffect, useEffectEvent } from 'react';
import { accountWord } from '../../../base/borrowed';
import { hour } from '../../columns/kit.tsx';
import { useFeed, usePlug, useShell, val } from '../core';
import { useLook } from '../look-up';
import { useAsked } from './Borrowed';
import './look-only.css';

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
