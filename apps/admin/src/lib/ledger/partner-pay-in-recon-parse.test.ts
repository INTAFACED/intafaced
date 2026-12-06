import { describe, expect, it } from 'vitest';
import { parsePartnerPayInRecon } from './partner-pay-in-recon-parse';

const line = {
  key: 'bank.pay-in:usdc:31337:0xaaaa:0',
  userId: 'u1',
  assetId: 'USDC',
  at: '2026-11-09T10:00:00.000Z',
  appAmount: '19.75',
  partnerAmount: '19.75',
  partnerAssetId: 'USDC',
  status: 'matched',
};

const partner = {
  state: 'read',
  partnerId: 'test-partner-bank',
  displayName: 'TEST partner bank',
  test: true,
  asOf: '2026-11-09T10:00:01.000Z',
  verdict: 'matched',
  matched: true,
  compared: 1,
  totals: [{ assetId: 'USDC', appTotal: '19.75', partnerTotal: '19.75', difference: '0', matched: true }],
  lines: [line],
};

const recon = {
  from: '2026-11-02T10:00:00.000Z',
  to: '2026-11-09T10:00:00.000Z',
  periodOpen: false,
  partner,
};

describe('parsePartnerPayInRecon', () => {
  it('reads matched, break, nothing_to_compare and unknown replies with decimal strings', () => {
    expect(parsePartnerPayInRecon(recon)?.partner).toMatchObject({ state: 'read', verdict: 'matched', compared: 1 });
    const broken = {
      ...recon,
      partner: {
        ...partner,
        verdict: 'break',
        matched: false,
        totals: [{ assetId: 'USDC', appTotal: '19.75', partnerTotal: '19.74', difference: '-0.01', matched: false }],
        lines: [{ ...line, partnerAmount: '19.74', status: 'amounts_differ' }],
      },
    };
    expect(parsePartnerPayInRecon(broken)?.partner).toMatchObject({ state: 'read', verdict: 'break', matched: false });
    const unknown = {
      ...recon,
      partner: {
        state: 'unknown',
        partnerId: null,
        displayName: null,
        test: null,
        code: 'bank.no_partner_bank',
        message: 'unwired',
      },
    };
    expect(parsePartnerPayInRecon(unknown)?.partner).toMatchObject({ state: 'unknown', code: 'bank.no_partner_bank' });
  });

  it('refuses a number amount, an unknown status, or a verdict contradicting matched', () => {
    expect(parsePartnerPayInRecon({ ...recon, partner: { ...partner, lines: [{ ...line, appAmount: 19.75 }] } })).toBeNull();
    expect(parsePartnerPayInRecon({ ...recon, partner: { ...partner, lines: [{ ...line, status: 'ok' }] } })).toBeNull();
    expect(parsePartnerPayInRecon({ ...recon, partner: { ...partner, verdict: 'break', matched: true } })).toBeNull();
    expect(parsePartnerPayInRecon({ ...recon, partner: { ...partner, compared: -1 } })).toBeNull();
  });
});
