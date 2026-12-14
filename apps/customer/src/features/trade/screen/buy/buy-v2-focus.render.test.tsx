// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../../../session';
import { BuyCard } from './BuyCard';
import { BuyReceiptSheet, BuyTicket } from './BuyTicket';
import type { CoinOption } from './order-plan';
import type { Receipt } from './receipt';
import type { MarketRow } from '../../../../data';

const MARKET: MarketRow = {
  symbol: 'BTC/USDT',
  base: 'BTC',
  quote: 'USDT',
  orderable: true,
  lotSize: '0.00001',
  tickSize: '0.01',
  minAmount: '0.00008',
  listedAt: null,
};

const COIN: CoinOption = {
  base: 'BTC',
  markets: { USDT: MARKET },
};

const FILLED_RECEIPT: Receipt = {
  orderId: 'ord-v2-1',
  status: 'filled',
  side: 'buy',
  amount: '0.005306',
  filled: '0.005306',
  cost: '500.00',
  average: '94218.50',
  quote: 'USDT',
  fee: { cost: '0.25', currency: 'USDT', usd: '0.25' },
};

const html = (node: React.ReactNode) => renderToString(<SessionProvider>{node}</SessionProvider>);

describe('/trade/buy V2 Bioluminescent Solid focus sheet and Obsidian Check receipt (project-state decision PR #4930, project-state decision PR #4936)', () => {
  beforeAll(() => {
    vi.useFakeTimers({ now: new Date('2026-12-14T12:00:00.000Z') });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  // Catches: regressions dropping the V2 focus sheet marker, 56px entry numeral role, or USD preset amount chips (100/250/500) on BuyTicket (missed by typecheck and cost math tests).
  it('renders BuyTicket with V2 56px entry numeral role, preset amount chips, and zero legacy lit chrome (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const markup = html(
      <BuyTicket
        coin={COIN}
        coins={[COIN]}
        side="buy"
        onSide={() => undefined}
        lockAsset={false}
        onPickCoin={() => undefined}
        onReceipt={() => undefined}
      />,
    );
    expect(markup).toContain('data-entry-role="entry-hero"');
    expect(markup).toContain('app-entry__amount app-num');
    expect(markup).toContain('app-chips--quick');
    for (const chip of ['100', '250', '500']) expect(markup).toContain(`>${chip}<`);
    expect(markup).not.toMatch(/lt-button|lit-surface/);
  });

  // Catches: regressions losing the Obsidian Check completion ring, hero filled figure, or Hairline breakdown rows in BuyReceiptSheet (missed by receipt data unit tests).
  it('renders BuyReceiptSheet with Obsidian Check mark, hero filled figure, and Hairline breakdown rows (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const markup = html(<BuyReceiptSheet receipt={FILLED_RECEIPT} coin={COIN} onDone={() => undefined} />);
    expect(markup).toContain('data-testid="receipt"');
    expect(markup).toContain('data-focus-sheet="v2-solid"');
    expect(markup).toContain('data-obsidian-check="true"');
    expect(markup).toContain('app-receipt__mark');
    expect(markup).toContain('app-lines');
    expect(markup).toContain('data-testid="receipt-cost"');
    expect(markup).toContain('data-testid="receipt-fee"');
    expect(markup).not.toContain('>TEST<');
  });

  // Catches: regressions reverting BuyCard back to the legacy lit form instead of the V2 elevated APP focus sheet frame (missed by types and lint).
  it('renders BuyCard inside an elevated V2 solid focus sheet frame with zero legacy lit chrome (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const markup = html(<BuyCard />);
    expect(markup).toContain('data-testid="buy-card"');
    expect(markup).toContain('data-focus-sheet="v2-solid"');
    expect(markup).toContain('app-sheet app-tradesheet');
    expect(markup).not.toMatch(/lt-button|lit-surface/);
  });
});
