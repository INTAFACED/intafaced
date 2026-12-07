import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import type { PortalApi } from '../../api';
import { profilePatch, sensitiveChanges, toForm } from '../account/model';
import type { BusinessProfile, ProfileChange } from '../account/schemas';
import { list, noop, ready } from '../account/testing';
import { BusinessSettingsView } from './BusinessSettings';

const profile: BusinessProfile = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  version: '3',
  displayName: 'TEST Shop',
  legalName: 'TEST Shop Ltd',
  address: { line1: '1 Test Street', line2: null, city: 'Testville', region: null, postalCode: 'T3ST', country: 'GB' },
  website: null,
  supportEmail: null,
  supportPhone: null,
  statementDescriptor: 'TEST SHOP',
  industry: null,
};
const change = (patch: Partial<ProfileChange>): ProfileChange => ({
  requestId: '33333333-3333-4333-8333-333333333333',
  seq: '1',
  status: 'applied',
  before: {},
  after: { website: 'https://shop.test' },
  sensitiveKeys: [],
  changeHash: 'sha256:aa',
  makerId: 'TEST-owner',
  checkerId: null,
  secondApproverId: null,
  reason: 'Add our website',
  checkerReason: null,
  createdAt: '2026-10-10T10:00:00.000Z',
  decidedAt: '2026-10-10T10:00:00.000Z',
  ...patch,
});
const base = {
  portal: {} as PortalApi,
  who: {
    merchantId: profile.merchantId,
    accountStatus: 'active',
    mode: 'gateway',
    kybStatus: 'approved',
    displayName: 'TEST Shop',
    legalName: 'TEST Shop Ltd',
  },
  profile: ready(profile),
  history: list([change({})]),
  me: 'TEST-owner',
  names: new Map<string, string>(),
  mayEdit: true,
  mayChangeRule: true,
  interactive: true,
  loadMoreHistory: noop,
  reload: noop,
};
const html = (props: Partial<Parameters<typeof BusinessSettingsView>[0]> = {}) =>
  renderToString(<BusinessSettingsView {...base} {...props} />);

describe('business details', () => {
  it('turns the form off with a reason for someone who may not edit, or without two-step sign-in', () => {
    expect(html({ mayEdit: false })).toContain('Only the account owner or an admin can change business details.');
    expect(html({ interactive: false })).toContain('Sign in with two-step verification to change business details.');
  });
  it('locks legal fields while verification is in review', () => {
    const out = html({ who: { ...base.who, kybStatus: 'pending' } });
    expect(out).toContain('Locked while your verification is in review.');
  });
});

describe('business details model', () => {
  it('sends only what changed, and clears with null', () => {
    const form = { ...toForm(profile), displayName: 'TEST Shop 2', statementDescriptor: '' };
    expect(profilePatch(profile, form)).toEqual({ displayName: 'TEST Shop 2', statementDescriptor: null });
    expect(profilePatch(profile, toForm(profile))).toEqual({});
  });
  it('treats an address edit as one sensitive change', () => {
    const form = { ...toForm(profile), city: 'Otherville' };
    const patch = profilePatch(profile, form);
    expect(Object.keys(patch)).toEqual(['address']);
    expect(sensitiveChanges(patch)).toEqual(['address']);
    expect(sensitiveChanges({ displayName: 'x', website: 'https://a.test' })).toEqual([]);
  });
});

describe('second approval and the name', () => {
  it('offers one control, never both turn-on and turn-off', () => {
    const out = html();
    // nothing tells it whether the setting is on: the page says so and offers no toggle that would guess
    expect(out).not.toContain('Turn on second approval');
    expect(out).not.toContain('Turn off second approval');
    expect(out).toContain('We can’t read this setting');
    expect(out).toContain('It can’t be changed until we can read it');
  });
  it('lets only the owner switch it, and says why to an admin', () => {
    const admin = html({ mayChangeRule: false, profile: ready({ ...profile, secondApprovalEnabled: true }) });
    expect(admin).toContain('Second approval is on.');
    expect(admin).toContain('Only the account owner can change this, because it also applies to admins.');
  });
});
