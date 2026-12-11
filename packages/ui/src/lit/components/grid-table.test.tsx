// GridTable and FreshnessTag: the kit's table named as a grid, and the freshness word with its time.
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FreshnessTag } from './freshness-tag.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('FreshnessTag', () => {
  const words = { live: 'Live', stale: 'Stale', unknown: 'Unknown', refused: 'Refused' };
  it('a stale feed keeps its time', () => {
    const out = html(<FreshnessTag asOf="2020-01-01T10:00:00Z" staleAfterMs={30000} words={words} asOfLabel="as of" timeZone="UTC" />);
    expect(out).toContain('data-freshness="stale"');
    expect(out).toContain('as of <time dateTime="2020-01-01T10:00:00.000Z"');
  });
});
