/** The mark of a coin, a share or a metal: its own logo, or its letters where there is none. The size comes from the page, in em. */
import { useEffect, useReducer } from 'react';
import { logo } from './logos.ts';

interface Asked {
  there: boolean;
  /** Held on to, so that whatever shows it next has it at once. */ readonly picture: HTMLImageElement;
  readonly came: Promise<void>;
}
const asked = new Map<string, Asked>();
function ask(url: string): Asked {
  const known = asked.get(url);
  if (known) return known;
  const picture = new Image();
  const one: Asked = {
    there: false,
    picture,
    came: new Promise((done) => {
      picture.onload = () => done(void (one.there = true));
      // One that doesn't come leaves its letter, and the next line that wants it asks again.
      picture.onerror = () => done(void asked.delete(url));
    }),
  };
  picture.src = url;
  asked.set(url, one);
  return one;
}

/** What nearly every first screen shows. Asked for before the names are known, their pictures stand there when the names come. */
const FIRST = 'BTC ETH SOL XRP DOGE GOLD SILVER CL XYZ100 BNB ADA HYPE LINK SUI AVAX LTC DOT UNI'.split(' ');
const SHARES = ['AAPL', 'TSLA'];
export function askFirst(): void {
  for (const url of [...FIRST.map((one) => logo(one)), ...SHARES.map((one) => logo(one, true))]) if (url) ask(url);
}

export function Coin({ symbol, share = false }: { symbol: string; share?: boolean }): React.JSX.Element {
  const url = logo(symbol, share),
    there = url !== null && asked.get(url)?.there === true,
    [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!url || there) return;
    let here = true;
    void ask(url).came.then(() => here && again());
    return () => void (here = false);
  }, [url, there]);
  return there ? (
    <img className="coin" src={url!} alt="" draggable={false} decoding="sync" />
  ) : (
    // While its picture is on its way one quiet letter holds the place: a name never stands beside nothing.
    <span className="coin letters" aria-hidden="true" style={url ? { opacity: 0.55 } : undefined}>
      {symbol.slice(0, url ? 1 : 2)}
    </span>
  );
}
