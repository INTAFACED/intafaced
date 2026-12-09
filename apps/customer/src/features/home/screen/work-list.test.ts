import { describe, expect, it } from 'vitest';
import { type HomeConfig, type WorkItem } from '@intafaced/contracts/home-work-items';
import { ratioPercent, workList, type SourceRead } from './work-list';

const config = (over: Partial<HomeConfig> = {}) =>
  ({
    state: 'ready',
    config: {
      workListCap: 5,
      workListOrder: null,
      searchResultCap: null,
      noticeStripLimit: null,
      recentActivityLimit: null,
      revision: 1,
      ...over,
    },
  }) as const;

const verify: WorkItem = {
  id: 'verification:u1',
  kind: 'verification',
  source: 'identity',
  severity: 'action',
  titleKey: 'identity.verification.start',
  link: '/verification',
};
const payout: WorkItem = {
  id: 'payout_waiting:p1',
  kind: 'payout_waiting',
  source: 'pay',
  severity: 'info',
  titleKey: 'pay.payout.waiting',
  link: '/pay/payouts',
};

const ready = (...items: WorkItem[]): SourceRead => ({ state: 'ready', items });
const all = (identity: SourceRead, bank: SourceRead, pay: SourceRead, trade: SourceRead = ready()) => ({ identity, bank, pay, trade });
const marginUse: WorkItem = {
  id: 'margin_use:test-venue-sim:0x1111111111111111111111111111111111111111:-',
  kind: 'margin_use',
  source: 'trade',
  severity: 'warning',
  titleKey: 'trade.margin_use.high',
  link: '/trade/positions',
  ratio: '0.8396',
};

describe('Home work list (HM-dashboard-03)', () => {
  it('carries svc-trade’s margin-use warning in the owner’s order, and names trade when it has not answered', () => {
    const list = workList(
      config({ workListOrder: ['verification', 'margin_use', 'payout_waiting'] }),
      all(ready(verify), ready(), ready(payout), ready(marginUse)),
    );
    expect(list).toMatchObject({ state: 'ready', items: [verify, marginUse, payout], missing: [] });
    expect(workList(config(), all(ready(), ready(), ready(), { state: 'failed', code: 'trade.margin_use_levels_unset' }))).toMatchObject({
      missing: [{ source: 'trade', state: 'failed', code: 'trade.margin_use_levels_unset' }],
    });
  });

  it("takes an owner's verify-first refusal as nothing of theirs to list yet, with or without a verification item", () => {
    const verifyFirst: SourceRead = { state: 'failed', code: 'denied.kyc_required', status: 403 };
    expect(workList(config(), all(ready(verify), verifyFirst, verifyFirst))).toMatchObject({ items: [verify], missing: [] });
    expect(workList(config(), all(ready(), verifyFirst, ready()))).toMatchObject({ items: [], missing: [] });
    // A KYC-sounding code on an outage is not a verify-first answer.
    expect(
      workList(config(), all(ready(verify), { state: 'failed', code: 'kyc.provider_unavailable', status: 503 }, ready())),
    ).toMatchObject({ missing: [{ source: 'bank', state: 'failed', code: 'kyc.provider_unavailable' }] });
    // Any other refusal stays named, verification item or not.
    expect(workList(config(), all(ready(verify), { state: 'failed', code: 'bank.unavailable' }, ready()))).toMatchObject({
      missing: [{ source: 'bank', state: 'failed', code: 'bank.unavailable' }],
    });
  });
});

describe('the loan-to-value a margin row shows', () => {
  it.each([
    ['0.85', '85%'],
    ['0.8512', '85.12%'],
    ['1', '100%'],
    ['1.2', '120%'],
    ['0.05', '5%'],
    ['0.005', '0.5%'],
    ['0', '0%'],
  ])('reads %s as %s, digit for digit', (ratio, shown) => {
    expect(ratioPercent(ratio)).toBe(shown);
  });
});
