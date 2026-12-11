import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../../../session/session', () => ({ useSession: () => ({ api: {}, userId: 'TEST-user' }) }));
import type { Resource } from '../../../../shared/resource';
import type { PortalApi } from '../api';
import type { MerchantRecord } from '../schemas';
import { CheckoutSettingsView } from './CheckoutSettings';
import { HomePanelsView } from './HomePanels';
import { InvoiceCreate } from './InvoiceCreate';

const ready = <T,>(data: T): Resource<T> => ({ status: 'ready', data });
const noop = () => undefined;
const merchant: MerchantRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  mode: 'gateway',
  status: 'active',
  kybStatus: 'approved',
  kybRef: null,
  feeBps: 150,
};
const rails = ready([
  { id: 'crypto-native', mode: 'sandbox' as const, usable: true, healthy: true },
  { id: 'card-sandbox', mode: 'sandbox' as const, usable: true, healthy: true },
]);
const panels = (patch: Partial<Parameters<typeof HomePanelsView>[0]> = {}) =>
  renderToString(
    <HomePanelsView
      merchant={merchant}
      role="owner"
      rails={rails}
      settings={ready({ status: 'not_configured' as const })}
      retryRails={noop}
      retrySettings={noop}
      {...patch}
    />,
  );

describe('Home panels, in plain words', () => {
  it('shows no lime chip for a completed state: the status chips are the soft ones', () => {
    const out = panels();
    expect(out).toContain('data-testid="pp-chip" class="lt-chip" data-status="done"');
    expect(out).not.toMatch(/bg-lime|text-lime|text-accent-text/);
  });
  it('tells one fee story, with the TEST label from the server and no basis points', () => {
    const test = panels({ merchant: { ...merchant, feeBps: 250, starterFee: { bps: 250, source: 'local_test' as const } } });
    expect(test).toContain('Starter fee 2.50% (TEST value) — taken when a payment settles');
    expect(test).not.toMatch(/bps|basis points/i);
    const none = panels({ merchant: { ...merchant, feeBps: null } });
    expect(none).toContain('No rate is set on your account.');
    expect(none).not.toMatch(/platform default|per payment|1\.5%/);
  });
  it('reads the checkout settings: not set up, or the website addresses it is set up for', () => {
    expect(panels()).toContain('isn’t set up, so customers');
    const configured = panels({
      settings: ready({
        status: 'configured' as const,
        profileId: '33333333-3333-4333-8333-333333333333',
        checkoutConfig: {},
        feeRouting: null,
        domains: ['shop.test.invalid'],
        createdAt: '2026-10-01T00:00:00.000Z',
      }),
    });
    expect(configured).toContain('shop.test.invalid');
    for (const old of ['No current-profile read is published', 'Checkout domains', 'Domains', 'Create checkout profile'])
      expect(configured).not.toContain(old);
  });
});

describe('checkout settings page', () => {
  const view = (settings: Resource<never> | Resource<import('./schemas').CheckoutSettings>) =>
    renderToString(<CheckoutSettingsView settings={settings as never} retry={noop} merchantId={merchant.id} authority={null} />);
  it('says plainly when nothing is set up', () => {
    expect(view(ready({ status: 'not_configured' as const }))).toContain('No website addresses set up');
  });
});




describe('asset choices', () => {
  it('is a select in the invoice form, not free text', () => {
    const out = renderToString(<InvoiceCreate portal={{} as PortalApi} />);
    expect(out).toMatch(/<select[^>]*>(<option[^>]*>[^<]*<\/option>)+<\/select>/);
    expect(out).toContain('The asset your customer pays in.');
    expect(out).not.toContain('For example USDT');
  });
});

