/** The mark of a coin, a share or a metal: its own logo, or its letters where there is none. The size comes from the page, in em. */
import { logo } from './logos.ts';

export function Coin({ symbol, share = false }: { symbol: string; share?: boolean }): React.JSX.Element {
  const url = logo(symbol, share);
  return url ? (
    <img className="coin" src={url} alt="" draggable={false} decoding="async" />
  ) : (
    <span className="coin letters" aria-hidden="true">
      {symbol.slice(0, 2)}
    </span>
  );
}
