import { useMemo, useState, type JSX } from 'react';
import { useSpeech } from '../../../speech/speech.ts';
import { cash } from '../../columns/figure.ts';
import { squareCode } from '../../you/qr.ts';
import { Sum } from '../family.tsx';
export function Ticket({ title, amount }: { title: string; amount: string | null }): JSX.Element {
  const { money } = useSpeech();
  return (
    <section className="till-ticket">
      <Sum>{money(amount === null ? '$–' : cash(amount))}</Sum>
      <bdi>{title}</bdi>
    </section>
  );
}
export function Code({ url, words, copy }: { url: string; words?: string; copy?: string }): JSX.Element {
  const rows = useMemo(() => squareCode(url), [url]),
    size = (rows?.length ?? 0) + 8,
    { say } = useSpeech(),
    [copied, set] = useState<'yes' | 'no' | null>(null);
  return (
    <>
      {rows ? (
        <svg role="img" aria-label={say('Scan in Pay')} shapeRendering="crispEdges" viewBox={`-4 -4 ${size} ${size}`}>
          <rect x="-4" y="-4" width={size} height={size} fill="white" />
          <path fill="black" d={rows.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('')} />
        </svg>
      ) : null}
      <p>{words ?? say(rows ? 'Press Scan in Pay, or open the link.' : 'Open the link to pay.')}</p>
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
        {copied === 'yes' ? say('Copied') : (copy ?? say('Copy link'))}
      </button>
      {copied === 'no' ? <input aria-label={say('Payment link')} value={url} readOnly onFocus={(e) => e.target.select()} /> : null}
    </>
  );
}
