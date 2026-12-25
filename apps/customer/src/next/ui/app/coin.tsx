/** The mark of a coin, a share or a metal: its own logo, or its letters where there is none. The size comes from the page, in em. */
import { useLayoutEffect, useRef, useState } from 'react';
import { logo } from './logos.ts';

/** Pictures that came. A browser has them at hand, so whatever shows one next begins with it and not with a letter. */
const came = new Set<string>();

/** What nearly every first screen shows. Asked for before the names are known, their pictures stand there when the names come. */
const FIRST = 'BTC ETH SOL XRP DOGE GOLD SILVER CL XYZ100 BNB ADA HYPE LINK SUI AVAX LTC DOT UNI'.split(' ');
const SHARES = ['AAPL', 'TSLA'];
/** Held on to, so that the browser keeps them. */
let first: readonly HTMLImageElement[] = [];
export function askFirst(): void {
  if (first.length > 0) return;
  first = [...FIRST.map((one) => logo(one)), ...SHARES.map((one) => logo(one, true))].flatMap((url) => {
    if (!url) return [];
    const picture = new Image();
    picture.onload = () => void came.add(url);
    picture.src = url;
    return [picture];
  });
}

export function Coin({ symbol, share = false }: { symbol: string; share?: boolean }): React.JSX.Element {
  const url = logo(symbol, share),
    picture = useRef<HTMLImageElement>(null),
    [drawn, set] = useState(() => (url && came.has(url) ? url : null)),
    there = url !== null && drawn === url;
  // It came before, but this one may have to wait for it again.
  useLayoutEffect(() => {
    if (there && !picture.current?.complete) set(null);
  }, [there]);
  return (
    <>
      {there ? null : (
        // While its picture is on its way one quiet letter holds the place: a name never stands beside nothing.
        <span className="coin letters" aria-hidden="true" style={url ? { opacity: 0.55 } : undefined}>
          {symbol.slice(0, url ? 1 : 2)}
        </span>
      )}
      {url ? (
        <img
          ref={picture}
          className="coin"
          src={url}
          alt=""
          draggable={false}
          decoding="sync"
          style={there ? undefined : { display: 'none' }}
          onLoad={() => {
            came.add(url);
            set(url);
          }}
        />
      ) : null}
    </>
  );
}
