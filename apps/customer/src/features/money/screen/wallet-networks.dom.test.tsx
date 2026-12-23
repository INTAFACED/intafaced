// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_CHAIN_ID, TestPolledProvider, TestWalletProvider } from '../../protocol';
import { TestResourceProvider } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { WhereItSits } from './WhereItSits';
import type { WalletRead } from './where-it-sits';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x00000000000000000000000000000000000000aa';
const VENUE_CHAIN = 421614;
const AS_OF = '2026-12-22T12:00:00.000Z';
const STATUS = { available: true, test: true, chainId: VENUE_CHAIN, venue: { id: 'test', displayName: 'TEST venue' }, deposit: null };
const PRICES = { published: true, test: true, source: 'TEST', asOf: AS_OF, prices: [{ asset: 'USDC', usd: '1' }] };
const VENUE = { asOf: AS_OF, rows: [], vaults: { read: false, notOffered: true }, staking: { read: false, detail: '' } };

const holds = (chainId: number, rows: { symbol: string; token: string | null; amount: string }[], unread: string[] = []): WalletRead => ({
  ok: true,
  chainId,
  address: OWNER,
  block: '16',
  asOf: AS_OF,
  rows,
  unread,
});
const unanswered = async () => ({ ok: false as const, reason: 'unreachable' as const, status: 503, message: 'TEST' });
const answer = (data: unknown) => ({ data: data as never, failure: null, reload: () => undefined });

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

type Product = 'desktop' | 'phone';
async function money(
  product: Product,
  onVenue: WalletRead,
  onApp: WalletRead | null,
  pools: 'ready' | 'failed' = 'ready',
  spending: { status: number; code?: string } | 'reading' | null = null,
) {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: product === 'desktop' }));
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root!.render(
      <TestResourceProvider
        value={(_load, key) => ({
          resource:
            key === 'assets:pairs'
              ? pools === 'ready'
                ? { status: 'ready', data: { tokens: [] } as never }
                : { status: 'failed', failure: { ok: false, reason: 'unreachable', status: 503, message: 'TEST' } }
              : key.startsWith('embedded-wallet-address:') && onApp === null
                ? { status: 'ready', data: { provider: null, wallet: null, gasSponsor: { set: false, code: '' } } as never }
                : { status: 'loading' },
          reload: () => undefined,
        })}
      >
        <TestSessionProvider value={{ api: { rest: unanswered, call: unanswered }, userId: 'u1' }}>
          <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: VENUE_CHAIN }}>
            <TestPolledProvider
              value={(_load, key) => {
                if (key === 'standing:prices') return answer(PRICES);
                if (key.startsWith('standing:venue-quotes:'))
                  return answer({ venueName: 'TEST venue', test: true, asOf: AS_OF, byAsset: new Map() });
                if (key.startsWith('assets:venue:')) return answer(VENUE);
                if (key.startsWith('assets:withdrawals:')) return answer({ asOf: AS_OF, value: [] });
                if (key.startsWith('standing:partner:'))
                  return spending === 'reading'
                    ? answer(null)
                    : spending
                      ? { ...answer(null), failure: { ok: false, reason: 'forbidden', message: 'TEST', ...spending } }
                      : answer([]);
                if (key.startsWith(`${OWNER}:${VENUE_CHAIN}:`)) return answer(onVenue);
                if (key.startsWith(`${OWNER}:${APP_CHAIN_ID}:`)) return answer(onApp);
                return answer(null);
              }}
            >
              <WhereItSits status={STATUS as never} />
            </TestPolledProvider>
          </TestWalletProvider>
        </TestSessionProvider>
      </TestResourceProvider>,
    ),
  );
  const at = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  return {
    at,
    card: document.querySelector(product === 'desktop' ? '[data-place="wallet"]' : '.app-accountcard[data-icon="wallet"]')?.textContent,
    spending: document.querySelector(product === 'desktop' ? '[data-place="partner"]' : '.app-accountcard[data-icon="pay"]')?.textContent,
    on: (chainId: number) => at('source-wallet')?.querySelector(`[data-testid="source-wallet-on"][data-chain-id="${chainId}"]`),
    total: at('standing-figure')?.getAttribute('data-total-usd'),
  };
}

describe.each(['desktop', 'phone'] as const)(
  'Money on the %s shows the wallet on the venue’s network and on the one Receive gives (#16528)',
  (product) => {
    // Catches: money that arrived at the address Receive gives, on the app's own network, missing from Money, or a coin without a
    // published price counted as dollars there (#16528); both networks' reads have one type, so only the drawn page shows it.
    it('coins on both networks count, each under its own network, and one without a price gets no dollar value', async () => {
      const page = await money(
        product,
        holds(VENUE_CHAIN, [{ symbol: 'USDC', token: '0xc1', amount: '5' }]),
        holds(APP_CHAIN_ID, [
          { symbol: 'USDC', token: '0xc1', amount: '7' },
          { symbol: 'TESTUSD', token: '0xe1', amount: '200' },
          { symbol: 'ETH', token: null, amount: '1.5' },
        ]),
      );
      expect(page.total).toBe('12.00');
      const cell = (chainId: number, asset: string, name: string) =>
        page.on(chainId)?.querySelector(`tr[data-asset="${asset}"] [data-cell="${name}"]`)?.textContent;
      expect(cell(VENUE_CHAIN, 'USDC', 'value')).toBe('$5.00');
      expect(cell(APP_CHAIN_ID, 'USDC', 'value')).toBe('$7.00');
      expect([cell(APP_CHAIN_ID, 'TESTUSD', 'amount'), cell(APP_CHAIN_ID, 'TESTUSD', 'value')]).toEqual(['200', 'No price published']);
      expect(page.on(APP_CHAIN_ID)?.textContent).toContain('Base Sepolia');
      const records = (asset: string) => document.querySelector(`a[href="/money/balance/${asset}?source=wallet"]`);
      expect(records('TESTUSD')).not.toBeNull();
      expect(page.on(APP_CHAIN_ID)?.querySelector('tr[data-asset="ETH"] a[href="/money/balance/ETH?source=wallet"]')).not.toBeNull();
    });

    // Catches: a wallet shown at $0.00 while one of its networks, or the list of coins there, could not be read (#16528); an empty
    // read and a failed one both leave no rows, so types pass it.
    it('a network that could not be read is named, never shown as empty', async () => {
      const down = await money(product, holds(VENUE_CHAIN, []), { ok: false });
      expect(down.card).not.toContain('$0.00');
      expect(down.at('assets-elsewhere')?.textContent).toContain('Base Sepolia');
      expect(down.on(APP_CHAIN_ID)?.textContent).toContain('Base Sepolia did not answer');
      if (product === 'desktop') expect(down.at('money-desk-holdings')?.textContent).toContain('Base Sepolia');
      expect(down.at('assets-tiles')?.textContent).not.toContain('Nothing is free to withdraw.');
      const unlisted = await money(product, holds(VENUE_CHAIN, []), holds(APP_CHAIN_ID, []), 'failed');
      expect(unlisted.card).not.toContain('$0.00');
      expect(unlisted.at('source-wallet-unlisted')?.textContent).toContain('Base Sepolia');
      if (product === 'phone') return;
      for (const here of [holds(VENUE_CHAIN, [], ['USDC']), { ok: false as const }]) {
        const partly = await money(product, here, holds(APP_CHAIN_ID, [{ symbol: 'USDC', token: '0xc1', amount: '7' }]));
        expect(partly.at('money-desk-holdings')?.querySelector('[data-holding="USDC"] .money-desk__value')?.textContent).toBe('Not known');
      }
    });

    // Catches: a browser wallet on the venue's network, which nothing here can read on the other one, told that network did not
    // answer, or losing the figures that were read (#16544); the reads have one type either way, so only the drawn page shows it.
    it('a network that cannot be asked through a browser wallet is named, and what was read stays whole', async () => {
      const page = await money(product, holds(VENUE_CHAIN, [{ symbol: 'USDC', token: '0xc1', amount: '5' }]), null);
      expect(page.total).toBe('5.00');
      expect(page.at('standing-missing')).toBeNull();
      expect(page.at('assets-elsewhere')?.textContent).toContain('Base Sepolia');
      expect(page.at('source-wallet-not-asked')?.textContent).toContain('Base Sepolia');
      expect(page.at('source-wallet')?.textContent).not.toContain('did not answer');
    });
  },
);

// Catches: the phone calling a spending account "Unavailable" to someone at Basic who never opened one, seen on the beta three
// times on 23 Dec 2026 (#16620); a refusal for want of verification and a failed read are one state, so types pass it.
it.each(['desktop', 'phone'] as const)(
  'Money on the %s tells a spending account that isn’t open from one that didn’t answer',
  async (product) => {
    const wallet = [holds(VENUE_CHAIN, [{ symbol: 'USDC', token: '0xc1', amount: '25' }]), holds(APP_CHAIN_ID, [])] as const;
    const basic = await money(product, ...wallet, 'ready', { status: 403, code: 'denied.kyc_required' });
    expect(basic.total).toBe('25.00');
    expect(basic.spending).toContain('Not opened');
    expect(basic.spending).not.toContain('Unavailable');
    const silent = await money(product, ...wallet, 'ready', { status: 503 });
    expect(silent.spending).toContain('Unavailable');
    expect(silent.spending).not.toMatch(/Not opened|\$0\.00/);
    expect(document.body.textContent).toContain('Some balances are unavailable and excluded.');
    // And calling balances unavailable or not known while they were still being read.
    await money(product, ...wallet, 'ready', 'reading');
    expect(document.body.textContent).not.toContain('Some balances are unavailable and excluded.');
    if (product === 'desktop') expect(document.querySelector('[data-holding="USDC"] .money-desk__value')?.textContent).toBe('Reading…');
  },
);
