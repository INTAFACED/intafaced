import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { IncomingRows } from './IncomingPayments';
import { type IncomingLine } from './contracts';

/** BK-acct-02 incoming half (J-bank-02 #7): money that came in, with timing, availability, returns and refusals in plain words. */

const line = (patch: Partial<IncomingLine> = {}): IncomingLine => ({
  id: 'line-1',
  kind: 'welcome_funds',
  direction: 'in',
  asset: 'USDT',
  amount: '50',
  postedAt: '2026-10-23T04:00:00.000Z',
  txId: 'tx-1',
  counterparty: null,
  ...patch,
});

describe('incoming payments', () => {
  it('keeps every amount at the end of its own row, however long (#12876)', () => {
    const html = renderToStaticMarkup(<IncomingRows lines={[line(), line({ id: 'line-2', kind: 'deposit', amount: '4000' })]} />);
    const rows = html.match(/<div class="[^"]*"[^>]*data-testid="incoming-line">/g) ?? [];
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toContain('lt-row-nowrap');
    expect(html.match(/class="lt-stack-tight lt-grow"/g)).toHaveLength(2);
  });
});
