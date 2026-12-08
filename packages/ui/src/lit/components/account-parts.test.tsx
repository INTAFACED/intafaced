import { describe, expect, it } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActivityList, ActivityRow } from '../index.js';
import { Parts } from '../templates/index.js';

const html = (n: React.ReactElement) => renderToStaticMarkup(n);

describe('account parts', () => {
  it('draws an activity line with its signed amount, masked when balances are hidden, a dash when unknown', () => {
    const shown = html(
      <ActivityList label="Recent">
        <ActivityRow initials="MK" title="Sent to Maya" time="Today" amount="−$40.00" direction="out" hidden={false} />
      </ActivityList>,
    );
    expect(shown).toContain('aria-label="Recent"');
    expect(shown).toContain('−$40.00');
    expect(shown).toContain('data-direction="out"');
    expect(html(<ActivityRow title="In" time="Now" amount="+$1.00" direction="in" hidden />)).not.toContain('+$1.00');
    expect(html(<ActivityRow title="In" time="Now" amount={null} direction="in" hidden={false} />)).toContain('—');
  });
});

describe('hero chart and parts', () => {
  it('masks the parts amounts when hidden and lays the legend on a row when asked', () => {
    const parts = [
      { label: 'Cash', value: '4.00' },
      { label: 'Crypto', value: '6.00' },
    ];
    const out = html(<Parts legend="row" hidden label="Mix" total="10.00" asset="USD" parts={parts} />);
    expect(out).toContain('data-legend="row"');
    expect(out).not.toContain('4.00');
  });
});
