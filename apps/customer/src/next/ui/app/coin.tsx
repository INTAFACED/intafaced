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

/**
 * Pictures that came, the one shown last at the end. Each is held by an element of its own: a browser may let go of a file that nothing shows, or ask for
 * it once more, and this one can be drawn in the meantime. An element of the page would hold on to everything that stood around it.
 */
const came = new Map<string, HTMLImageElement>();
/** More than a phone's page shows at once. The others come from the browser's own store. */
const MOST = 64;
function keep(url: string): void {
  let own = came.get(url);
  if (!own) {
    own = new Image();
    own.src = url;
  }
  came.delete(url);
  came.set(url, own);
  if (came.size > MOST) came.delete(came.keys().next().value!);
}
const stands = (picture: HTMLImageElement | undefined): boolean => !!picture && picture.complete && picture.naturalWidth > 0;

export function Coin({ symbol, share = false }: { symbol: string; share?: boolean }): React.JSX.Element {
  const url = logo(symbol, share),
    picture = useRef<HTMLImageElement>(null),
    [drawn, set] = useState(() => (url && came.has(url) ? url : null)),
    there = url !== null && drawn === url,
    kept = url !== null && !there ? came.get(url) : undefined;
  // It came before, but this one may have to wait for it again.
  useLayoutEffect(() => {
    const el = picture.current;
    if (!el || !url) return;
    if (there && !el.complete) set(null);
    else if (!there && stands(el)) {
      keep(url);
      set(url);
    }
  }, [there, url]);
  return (
    <>
      {there ? null : kept && stands(kept) ? (
        <Kept picture={kept} />
      ) : (
        // While its picture is on its way one quiet letter holds the place: a name never stands beside nothing.
        <span className="coin letters" aria-hidden="true" style={url ? { ...RING, gridArea: '1 / 1', opacity: 0.55 } : RING}>
          {symbol.slice(0, url ? 1 : 2)}
        </span>
      )}
      {url ? (
        <img
          // Another coin gets an element of its own, so that nothing of the one before can stand in it.
          key={url}
          ref={picture}
          className="coin"
          src={url}
          alt=""
          draggable={false}
          loading="lazy"
          decoding={there ? 'sync' : 'async'}
          style={there ? undefined : { gridArea: '1 / 1', opacity: 0 }}
          onLoad={() => {
            keep(url);
            set(url);
          }}
        />
      ) : null}
    </>
  );
}

/** The same picture, drawn from the one that is held, for as long as the page's own is on its way again. */
function Kept({ picture }: { picture: HTMLImageElement }): React.JSX.Element {
  const at = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const el = at.current!,
      high = Math.max(1, Math.round(el.clientHeight * devicePixelRatio));
    el.height = high;
    el.width = Math.max(1, Math.round((high * picture.naturalWidth) / picture.naturalHeight));
    el.getContext('2d')?.drawImage(picture, 0, 0, el.width, el.height);
  }, [picture]);
  return (
    <span className="coin" aria-hidden="true" style={{ gridArea: '1 / 1' }}>
      <canvas ref={at} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'inherit', borderRadius: 'inherit' }} />
    </span>
  );
}
