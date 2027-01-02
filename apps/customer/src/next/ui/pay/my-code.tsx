/** Their own name, large enough to read out to somebody, with a code that a phone's camera opens. Whoever scans it stands in front of the form that pays them. */
import { useMemo, type JSX } from 'react';
import { useKnown, usePlug } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import { Copy } from '../you/kept/copy.tsx';
import { squareCode } from '../you/qr.ts';
import { CHOOSE, isGiven, MyName } from './my-name.tsx';
import './pay.css';

export const linkTo = (handle: string, origin: string): string => `${origin}/my/pay/to/${encodeURIComponent(handle)}`;
/** The name in such a link of our own. Null: it is another link, or one to somewhere else. */
export function nameIn(text: string, origin: string): string | null {
  const start = `${origin}/my/pay/to/`.toLowerCase(),
    is = text.trim();
  return is.toLowerCase().startsWith(start) ? (/^([a-z0-9_]{3,32})\/?$/i.exec(is.slice(start.length))?.[1] ?? null) : null;
}
export function Square({ of, label }: { of: string; label: string }): JSX.Element | null {
  const code = useMemo(() => squareCode(of), [of]);
  if (!code) return null;
  const n = code.length;
  return (
    <svg viewBox={`-3 -3 ${n + 6} ${n + 6}`} shapeRendering="crispEdges" role="img" aria-label={label}>
      <path d={code.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('')} />
    </svg>
  );
}
export function MyCode({ says, go }: { says: string; go(to: Page): void }): JSX.Element | null {
  const me = useKnown(usePlug().person?.me);
  if (!me) return null;
  if (!me.findable) return <MyName className="pay-hidden" go={go} />;
  const link = linkTo(me.handle, location.origin);
  const given = isGiven(me);
  return (
    <div className="pay-code">
      <Square of={link} label={`A code that opens a payment to @${me.handle}`} />
      <div>
        {given ? (
          <>
            <strong className="long">Choose a name people can say</strong>
            <p>Until then you are @{me.handle}, and this code pays you.</p>
          </>
        ) : (
          <>
            <strong className={me.handle.length > 13 ? 'long' : undefined}>@{me.handle}</strong>
            <p>{says}</p>
          </>
        )}
        <span>
          {given ? (
            <button type="button" className="press" onClick={() => go(CHOOSE)}>
              Choose a name
            </button>
          ) : (
            <Copy key={me.handle} of={`@${me.handle}`}>
              Copy name
            </Copy>
          )}
          <Copy key={link} of={link}>
            Copy link
          </Copy>
        </span>
      </div>
    </div>
  );
}
