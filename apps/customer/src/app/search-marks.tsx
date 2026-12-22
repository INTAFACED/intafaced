import './finder-trade.css';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Span } from './search-pieces';

export function UnreadMarks({ into, text, spans }: { into: HTMLElement | null; text: string; spans: readonly Span[] }) {
  if (!into || !spans.length) return null;
  const out: ReactNode[] = [];
  let at = 0;
  for (const { from, to } of spans) {
    out.push(text.slice(at, from), <u key={from}>{text.slice(from, to)}</u>);
    at = to;
  }
  return createPortal(out, into);
}
