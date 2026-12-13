import * as React from 'react';
import { type AsOf, asOfIso, formatAsOf, freshnessOf, type Freshness } from '../../components/freshness.js';
import { useFreshnessClock } from '../../components/use-freshness-clock.js';

const TONE: Record<Freshness, 'up' | 'neutral' | 'down'> = { live: 'up', stale: 'neutral', unknown: 'neutral', refused: 'down' };

export interface FreshnessTagProps {
  asOf: AsOf;
  staleAfterMs: number;
  refused?: boolean;
  words: Record<Freshness, string>;
  asOfLabel: string;
  timeZone?: string;
  locale?: string;
  reason?: string;
}

export function FreshnessTag({ asOf, staleAfterMs, refused, words, asOfLabel, timeZone, locale, reason }: FreshnessTagProps) {
  const now = useFreshnessClock({ asOf, staleAfterMs, refused });
  const kind = freshnessOf({ asOf, now, staleAfterMs, refused });
  const iso = kind === 'live' || kind === 'stale' ? asOfIso(asOf) : null;
  const shown = iso ? formatAsOf(asOf, { timeZone, locale, now }) : null;
  return (
    <span role="status" className="lit-tag" data-tone={TONE[kind]} data-freshness={kind} title={reason}>
      <span data-part="word">{words[kind]}</span>
      {iso && shown ? (
        <span>
          {asOfLabel}{' '}
          <time dateTime={iso} className="lt-num">
            {shown}
          </time>
        </span>
      ) : null}
      {reason ? <span className="lt-sr">{reason}</span> : null}
    </span>
  );
}
