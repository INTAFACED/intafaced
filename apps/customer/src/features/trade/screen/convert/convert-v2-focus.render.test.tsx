import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SessionProvider } from '../../../session';
import { TestResourceProvider } from '../../../../shared/resource';
import { ConvertFaq } from './ConvertFaq';
import { LimitConvert } from './LimitConvert';
import { RouteCard } from './RouteCard';
import { ConvertReceiptSheet } from './index';
import type { MarketRow } from '../../../../data';
import type { Fill } from './convert-flow';

const MARKET: MarketRow = {
  symbol: 'ETH/USDT',
  base: 'ETH',
  quote: 'USDT',
  orderable: true,
  lotSize: '0.0001',
  tickSize: '0.01',
  minAmount: '0.001',
  listedAt: null,
};

const FILL: Fill = {
  quoteId: 'q-1',
  fillId: 'f-1',
  takerOrderId: 't-1',
  makerOrderId: 'm-1',
  symbol: 'ETH/USDT',
  side: 'buy',
  inAsset: 'USDT',
  inAmount: '500.00',
  outAsset: 'ETH',
  outAmount: '0.1917',
  fillPrice: '2608.05',
  fillNotional: '500.00',
  convertSpreadBps: 10,
  source: { kind: 'book', symbol: 'ETH/USDT', asOf: '2026-12-14T12:00:00.000Z' },
  expiresAt: '2026-12-14T12:00:30.000Z',
  acceptedAt: '2026-12-14T12:00:01.000Z',
  settledAt: '2026-12-14T12:00:02.000Z',
};

const html = (node: React.ReactNode) =>
  renderToString(
    <TestResourceProvider value={() => ({ resource: { status: 'loading' }, reload: () => undefined })}>
      <SessionProvider>{node}</SessionProvider>
    </TestResourceProvider>,
  );

describe('/trade/convert V2 Bioluminescent Solid focus sheet and Obsidian Check receipt (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: regressions dropping the V2 focus sheet mark, Obsidian Check ring, or Hairline receipt lines in ConvertReceiptSheet (missed by convert-flow unit tests).
  it('renders ConvertReceiptSheet with V2 focus sheet mark, Obsidian Check ring, and Hairline receipt rows (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const markup = html(<ConvertReceiptSheet result={FILL} market={MARKET} onDone={() => undefined} />);
    expect(markup).toContain('data-testid="cvt-receipt"');
    expect(markup).toContain('data-focus-sheet="v2-solid"');
    expect(markup).toContain('data-obsidian-check="true"');
    expect(markup).toContain('app-receipt__mark');
    expect(markup).toContain('data-testid="cvt-paid"');
    expect(markup).toContain('data-testid="cvt-received"');
    expect(markup).toContain('app-lines');
  });

  // Catches: regressions removing V2 focus sheet framing, entry-hero numeral role, or USD preset chips on RouteCard/LimitConvert, or reintroducing lit chrome in ConvertFaq (missed by typecheck).
  it('renders RouteCard and LimitConvert with V2 focus sheet markers, 56px entry numeral role, preset amount chips, and clean ConvertFaq (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const route = html(<RouteCard from="USDT" to="ETH" />);
    expect(route).toContain('data-focus-sheet="v2-solid"');
    expect(route).toContain('data-entry-role="entry-hero"');
    expect(route).toContain('app-sheet app-tradesheet');

    const limit = html(
      <LimitConvert
        tools={{ convertLimits: async () => ({ ok: true, data: [] }) } as never}
        market={MARKET}
        side="buy"
        from="USDT"
        to="ETH"
        available="1000.00"
        price="2608.05"
        paused={false}
      />,
    );
    expect(limit).toContain('data-entry-role="entry-hero"');
    for (const chip of ['100', '250', '500']) expect(limit).toContain(`>${chip}<`);

    const faq = html(<ConvertFaq />);
    expect(faq).toContain('data-testid="cvt-faq"');
    expect(faq).not.toMatch(/lt-button|lit-surface/);
  });
});
