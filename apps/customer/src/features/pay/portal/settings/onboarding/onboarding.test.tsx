import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import type { PortalApi } from '../../api';
import type { MerchantRecord } from '../../schemas';
import type { Progress } from '../account/schemas';
import { failed, noop, ready } from '../account/testing';
import { ComplianceView } from './Compliance';
import { OnboardingView, stepStates, type OnboardingViewProps } from './Onboarding';

const merchant: MerchantRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  mode: 'gateway',
  status: 'active',
  kybStatus: 'approved',
  kybRef: 'ref-1',
  feeBps: 150,
};
const progress = (patch: Partial<Progress> = {}): Progress => ({
  merchantId: merchant.id,
  business: { done: true, missing: [] },
  documents: { state: 'pending_vendor' },
  terms: { state: 'not_configured' },
  destination: { present: false, destinations: [] },
  kybStatus: 'none',
  merchantStatus: 'pending',
  blocking: ['documents_pending_vendor', 'terms_not_configured'],
  ...patch,
});
const base: OnboardingViewProps = {
  portal: {} as PortalApi,
  merchant: null,
  kyb: ready(null),
  progress: ready(null),
  history: null,
  loadMoreHistory: noop,
  rails: ready([{ id: 'crypto-native', capabilities: ['payout'], mode: 'sandbox' as const, usable: true, healthy: true }]),
  starterFee: { bps: 150, source: 'local_test' as const },
  saved: null,
  onCreated: noop,
  onKybSubmitted: noop,
  onDestinationSaved: noop,
  retry: noop,
};
const unconfirmed = { activation: 'unconfirmed', status: 'active', activatedAt: null, reason: 'no_activation_record' } as const;
const html = (props: Partial<OnboardingViewProps>) => renderToString(<OnboardingView {...base} {...props} />);

describe('setup overview', () => {
  it('falls back to the account record when progress cannot be read', () => {
    const states = stepStates({
      merchant: { ...merchant, kybStatus: 'pending' },
      kyb: ready({ kybStatus: 'pending', kybRef: 'r', mode: 'gateway' }),
      progress: failed('pay.not_built', 501, 'not_supported'),
      saved: null,
    });
    expect(states.business).toBe('done');
    expect(states.verification).toBe('waiting');
    expect(states.destination).toBe(false);
  });
  it('uses the saved destinations the service reports', () => {
    const states = stepStates({
      merchant,
      kyb: ready(null),
      progress: ready(
        progress({
          destination: { present: true, destinations: [{ railId: 'bank', kind: 'bank', destinationMasked: '••••1234' }] },
          kybStatus: 'approved',
        }),
      ),
      saved: null,
    });
    expect(states.destination).toBe(true);
    expect(states.payout).toBe('done');
  });
});

describe('business step', () => {
  it('names the starting fee as the blocker and keeps account creation off', () => {
    const out = html({ step: 'business', starterFee: null });
    expect(out).toContain('Pricing is not set for this account');
    expect(out).toContain('Opening new accounts isn’t possible here.');
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Create my account<\/button>/);
  });
});

describe('go-live step', () => {
  const live = { step: 'go-live' as const, merchant: { ...merchant, status: 'pending' as const, kybStatus: 'pending' as const } };
  it('shows the saved destination masked, the live status and the terms blocker', () => {
    const out = html({
      ...live,
      progress: ready(
        progress({
          kybStatus: 'pending',
          destination: { present: true, destinations: [{ railId: 'bank-sandbox', kind: 'bank', destinationMasked: '••••4321' }] },
        }),
      ),
    });
    expect(out).toContain('••••4321');
    expect(out).toContain('Waiting for your verification to be approved');
    expect(out).toContain('No terms of service to accept');
    expect(out).toContain('TEST VALUE');
    expect(out).not.toContain('You are live');
  });
  it('says live payments wait for INTAFACED even once verified', () => {
    const out = html({ ...live, merchant, progress: ready(progress({ kybStatus: 'approved' })) });
    expect(out).toContain('Waiting for INTAFACED to switch it on');
  });
});

describe('compliance', () => {
  const history = {
    status: 'ready' as const,
    items: [
      {
        seq: '1',
        fromStatus: 'pending',
        toStatus: 'approved',
        kybRef: 'TEST',
        decidedBy: 'intafaced' as const,
        reason: 'INTERNAL NOTE MUST NOT DISPLAY',
        at: '2026-10-16T00:00:00Z',
      },
    ],
    hasMore: true,
    more: 'idle' as const,
  };
  it('keeps verification separate from screening, never shows screening data, and hides internal notes', () => {
    const out = renderToString(
      <ComplianceView
        current={ready({ kybStatus: 'approved', kybRef: 'TEST-reference', mode: 'gateway' })}
        activation={ready(unconfirmed)}
        history={history}
        loadMore={noop}
        reload={noop}
      />,
    );
    expect(out).toContain('Approved');
    expect(out).toContain('Verification is not a screening result');
    expect(out).toContain('Results are not shown here');
    expect(out).toContain('TEST-reference');
    expect(out).toContain('Changed by INTAFACED');
    expect(out).toContain('Document checks are not connected here');
    expect(out).not.toContain('INTERNAL NOTE');
    expect(out).toContain('Load more');
  });
  it('reads activation as unconfirmed beside an approved verification, and never as a screening result', () => {
    const out = renderToString(
      <ComplianceView
        current={ready({ kybStatus: 'approved', kybRef: 'TEST-reference', mode: 'gateway' })}
        activation={ready(unconfirmed)}
        history={history}
        loadMore={noop}
        reload={noop}
      />,
    );
    const facts = out.slice(out.indexOf('data-testid="pp-activation"'));
    expect(facts).toContain('Unconfirmed');
    expect(facts).not.toContain('<dt>Active since</dt>');
    expect(out).toContain('no recorded activation decision');
    expect(out).toContain('It is not a screening result');
    expect(out).not.toMatch(/screening (passed|cleared|complete)|(passed|cleared) screening/i);
  });
  it('shows a confirmed activation with its recorded time, and a failed read as a refusal that keeps the record', () => {
    const at = '2026-10-29T10:00:00.000Z';
    const confirmed = renderToString(
      <ComplianceView
        current={ready({ kybStatus: 'approved', kybRef: 'TEST-reference', mode: 'gateway' })}
        activation={ready({ activation: 'confirmed', status: 'active', activatedAt: at })}
        history={history}
        loadMore={noop}
        reload={noop}
      />,
    );
    expect(confirmed).toContain('Confirmed');
    expect(confirmed).toContain('<dt>Active since</dt>');
    expect(confirmed).toContain(`dateTime="${at}"`);
    const refused = renderToString(
      <ComplianceView
        current={ready({ kybStatus: 'approved', kybRef: 'TEST-reference', mode: 'gateway' })}
        activation={failed('pay.merchant_ops_not_merchant', 403)}
        history={history}
        loadMore={noop}
        reload={noop}
      />,
    );
    expect(refused).not.toContain('data-testid="pp-activation"');
    expect(refused).not.toContain('Confirmed');
    expect(refused).toContain('TEST-reference');
  });
});
