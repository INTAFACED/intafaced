import { useMemo, useState, type JSX } from 'react';
import { cash } from '../../columns/kit.tsx';
import { squareCode } from '../../you/qr.ts';
import { Sum } from '../family.tsx';
export function Ticket({ title, amount }: { title: string; amount: string | null }): JSX.Element {
  return (
    <section className="till-ticket">
      <Sum>{amount === null ? '$–' : cash(amount)}</Sum>
      <bdi>{title}</bdi>
    </section>
  );
}
export function Code({ url, words, copy = 'Copy link' }: { url: string; words?: string; copy?: string }): JSX.Element {
  const rows = useMemo(() => squareCode(url), [url]),
    size = (rows?.length ?? 0) + 8,
    [copied, set] = useState<'yes' | 'no' | null>(null);
  return (
    <>
      {rows ? (
        <svg role="img" aria-label="Scan in Pay" shapeRendering="crispEdges" viewBox={`-4 -4 ${size} ${size}`}>
          <rect x="-4" y="-4" width={size} height={size} fill="white" />
          <path fill="black" d={rows.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('')} />
        </svg>
      ) : null}
      <p>{words ?? (rows ? 'Press Scan in Pay, or open the link.' : 'Open the link to pay.')}</p>
      <button
        className="press"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            set('yes');
          } catch {
            set('no');
          }
        }}
      >
        {copied === 'yes' ? 'Copied' : copy}
      </button>
      {copied === 'no' ? <input aria-label="Payment link" value={url} readOnly onFocus={(e) => e.target.select()} /> : null}
    </>
  );
}
