/** The mark of a coin, a share or a metal: its own logo, or its letters where there is none. The size comes from the page, in em. */
import { useLayoutEffect, useRef, useState } from 'react';
import { logo } from './logos.ts';

/** Letters stand free like every real mark, in a fine ring of their own ink: on a grey disc they look like a picture that didn't come. */
const RING = {
  background: 'none',
  boxShadow: 'inset 0 0 0 1px color-mix(in srgb, currentColor 34%, transparent)',
  fontWeight: 560,
  letterSpacing: '0.01em',
} as const;

/** Pictures that came. A browser has them at hand, so whatever shows one next begins with it and not with a letter. */
const came = new Set<string>();

export function Coin({ symbol, share = false }: { symbol: string; share?: boolean }): React.JSX.Element {
  const url = logo(symbol, share),
    picture = useRef<HTMLImageElement>(null),
    [drawn, set] = useState(() => (url && came.has(url) ? url : null)),
    there = url !== null && drawn === url;
  // It came before, but this one may have to wait for it again.
  useLayoutEffect(() => {
    const el = picture.current;
    if (!el) return;
    if (there && !el.complete) set(null);
    else if (!there && url && el.complete && el.naturalWidth > 0) {
      came.add(url);
      set(url);
    }
  }, [there, url]);
  return (
    <>
      {there ? null : (
        // While its picture is on its way one quiet letter holds the place: a name never stands beside nothing.
        <span className="coin letters" aria-hidden="true" style={url ? { ...RING, gridArea: '1 / 1', opacity: 0.55 } : RING}>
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
          loading="lazy"
          decoding="async"
          style={there ? undefined : { gridArea: '1 / 1', opacity: 0 }}
          onLoad={() => {
            came.add(url);
            set(url);
          }}
        />
      ) : null}
    </>
  );
}
