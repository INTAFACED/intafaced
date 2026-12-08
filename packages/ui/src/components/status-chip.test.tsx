import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StatusChip } from './status-chip.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

// TEST timestamps, fixed.
const NOW = Date.UTC(2026, 9, 17, 14, 5, 0);
const AS_OF = '2026-10-17T14:03:07Z';

describe('StatusChip derived kind', () => {
  const base = { now: NOW, staleAfterMs: 5 * 60_000 };
  it('live when recent', () => {
    expect(html(<StatusChip {...base} asOf={AS_OF} />)).toContain('data-freshness="live"');
  });
  it('stale when older than staleAfterMs', () => {
    expect(html(<StatusChip {...base} asOf={AS_OF} staleAfterMs={60_000} />)).toContain('data-freshness="stale"');
  });
  it('unknown without asOf, refused wins', () => {
    expect(html(<StatusChip {...base} />)).toContain('data-freshness="unknown"');
    expect(html(<StatusChip {...base} asOf={AS_OF} refused />)).toContain('data-freshness="refused"');
  });
});

describe('StatusChip as-of display', () => {
  it('renders "<Word> · as of 14:03:07" inside a time element with dateTime', () => {
    const out = html(<StatusChip {...{ now: NOW, staleAfterMs: 300_000 }} asOf={AS_OF} showAsOf timeZone="UTC" locale="en-GB" />);
    expect(out).toContain('<time dateTime="2026-10-17T14:03:07.000Z"');
    expect(out).toContain('>14:03:07</time>');
    expect(out.replace(/<[^>]+>/g, '')).toContain('Live · as of 14:03:07');
  });
});

describe('StatusChip reason', () => {
  it('is in the title and in an sr-only span', () => {
    const out = html(<StatusChip kind="refused" reason="Venue rejected the quote" />);
    expect(out).toContain('title="Venue rejected the quote"');
    expect(out).toContain('<span class="sr-only">Venue rejected the quote</span>');
  });
});

describe('StatusChip server markup', () => {
  // renderToStaticMarkup never runs effects: with or without `now` it must render once, not throw and schedule nothing.
  it('renders without now (own clock) and still derives the kind', () => {
    const timers: unknown[] = [];
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      timers.push(args);
      return realSetTimeout(...args);
    }) as typeof setTimeout;
    try {
      const out = html(<StatusChip asOf={Date.now()} staleAfterMs={60_000} />);
      expect(out).toContain('data-freshness="live"');
      expect(out).toContain('>Live<');
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    expect(timers).toHaveLength(0);
  });
  it('renders with a pinned now, identical on every render', () => {
    const el = <StatusChip asOf={AS_OF} now={NOW} staleAfterMs={60_000} showAsOf timeZone="UTC" locale="en-GB" />;
    expect(html(el)).toBe(html(el));
    expect(html(el)).toContain('data-freshness="stale"');
  });
});
