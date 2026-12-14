import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TestResourceProvider } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { TestWalletProvider } from '../../protocol';
import { MoveMoneySheet, MoveReceiptView } from './MoveMoneySheet';

const html = (node: React.ReactNode) =>
  renderToString(
    <TestResourceProvider value={() => ({ resource: { status: 'loading' }, reload: () => undefined })}>
      <TestSessionProvider value={{ api: {}, userId: 'u-v2' } as never}>
        <TestWalletProvider value={{ chainId: 421614, read: async () => null, sign: async () => ({ status: 'rejected' }) } as never}>
          {node}
        </TestWalletProvider>
      </TestSessionProvider>
    </TestResourceProvider>,
  ).replace(/<!-- -->/g, '');

describe('/money/move V2 Bioluminescent Solid focus sheet and Obsidian Check receipt (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: regressions dropping the V2 focus sheet mark, Obsidian Check ring, solid full-weight hero cents, or reintroducing a visible TEST fee suffix in MoveReceiptView (missed by typecheck and lint).
  it('renders MoveReceiptView with V2 focus sheet mark, Obsidian Check ring, solid full-weight hero cents, and zero TEST fee suffix (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const markup = html(
      <MoveReceiptView
        done={{
          tab: 'deposit',
          hash: '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
          sent: '250.00',
          asset: 'USDC',
          at: '2026-12-14T12:00:00.000Z',
          record: {
            hash: '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
            amount: '250.00',
            asset: 'USDC',
            status: 'credited',
            seenAt: '2026-12-14T12:00:00.000Z',
          } as never,
        }}
        chainId={421614}
        readReceipt={async () => null}
        tradingNow="275.00"
        walletNow="750.00"
        terms={null}
        test={true}
        back="Back to Money"
        onClose={() => undefined}
      />,
    );
    expect(markup).toContain('data-testid="move-receipt"');
    expect(markup).toContain('data-focus-sheet="v2-solid"');
    expect(markup).toContain('data-obsidian-check="true"');
    expect(markup).toContain('app-receipt__mark');
    expect(markup).toContain('app-hero app-num');
    expect(markup).toContain('app-lines');
    expect(markup).not.toContain(' TEST<');
  });

  // Catches: regressions removing the V2 Bioluminescent Solid focus sheet wrapper or reintroducing legacy lit chrome on MoveMoneySheet (missed by types and existing flow tests).
  it('renders MoveMoneySheet inside V2 Bioluminescent Solid focus sheet without legacy lit chrome (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const markup = html(<MoveMoneySheet start="deposit" onClose={() => undefined} />);
    expect(markup).toContain('data-system="app"');
    expect(markup).toContain('data-focus-sheet="v2-solid"');
    expect(markup).toContain('app-sheet');
    expect(markup).not.toMatch(/lt-button|lit-surface/);
  });
});
