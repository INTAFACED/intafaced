import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { voltPartsCopy } from './volt-parts-copy';

const PartsText = voltPartsCopy.Copy;

export function formatBpsPercent(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const frac = Math.abs(bps % 100);
  if (frac === 0) return String(whole);
  const decimals = String(frac).padStart(2, '0').replace(/0+$/, '');
  return `${bps < 0 ? '-' : ''}${Math.abs(whole)}.${decimals}`;
}

export function Limit({ count, limit, cap, onChange }: { count: number; limit: number; cap: number; onChange: (limit: number) => void }) {
  if (count < limit) return null;
  return (
    <div className="lt-toolbar">
      <small className="lt-hint">
        <PartsText k="showing" />
        {count}
        <PartsText k="requestedLimit" />
        {limit}
        <PartsText k="atATime" />
      </small>
      {count >= limit && limit < cap ? (
        <Button tone="secondary" onClick={() => onChange(Math.min(cap, limit + 50))}>
          <PartsText k="showMore" />
        </Button>
      ) : count >= cap ? (
        <small className="lt-hint">
          <PartsText k="publishedLimit" />
          {cap}
          <PartsText k="olderRows" />
        </small>
      ) : null}
    </div>
  );
}

export function Details({ items }: { items: readonly [string, ReactNode][] }) {
  return (
    <dl className="lt-kv">
      {items.map(([label, value], index) => (
        <div key={index}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
