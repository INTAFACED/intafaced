import { describe, expect, it } from 'vitest';
import {
  buildDefineBody,
  buildUpdateBody,
  describeAccountSet,
  emptyControlForm,
  formFromControl,
  runInstant,
  runMargin,
  type ControlForm,
} from './reconciliation';
import { CONTROL_ID, controlView } from './reconciliation-fixtures.test-util';
import { updateReconciliationControlInputSchema } from '@intafaced/contracts/ledger-reconciliation';

const REASON = 'LOCAL TEST define the USDT floor control';
const form = (extra: Partial<ControlForm> = {}): ControlForm => ({ ...emptyControlForm(), assetId: 'USDT', reason: REASON, ...extra });

describe('define body: what the founder typed, and nothing filled in', () => {
  it('a blank tolerance is sent blank, so svc-ledger answers ops.control_policy_unset itself', () => {
    const built = buildDefineBody(form({ activate: true, cadence: 'daily', hour: '6', minute: '30', severity: 'warning' }));
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.body).toEqual({
      template: 'threshold',
      schedule: { cadence: 'daily', hour: 6, minute: 30 },
      severity: 'warning',
      accountSet: { mode: 'query', assetId: 'USDT' },
      reason: REASON,
      activate: true,
    });
    expect(built.body).not.toHaveProperty('tolerance');
  });
  it('typed 0 is a tolerance of zero, not a blank', () => {
    const built = buildDefineBody(form({ toleranceDefault: '0', toleranceByAsset: 'BTC=0.5' }));
    expect(built.ok && built.body.tolerance).toEqual({ default: '0', byAsset: { BTC: '0.5' } });
  });
  it('an account set with no filter is refused before it is sent, naming the contract code', () => {
    const built = buildDefineBody(form({ assetId: '' }));
    expect(built).toMatchObject({ ok: false });
    expect(!built.ok && built.why).toContain('ops.control_policy_unset');
  });
  it('a rail boundary is sent as the rail, kept through an edit, and refused beside an owner filter', () => {
    const built = buildDefineBody(form({ template: 'outside_balance', rail: 'crypto-native', toleranceDefault: '0' }));
    expect(built.ok && built.body.accountSet).toEqual({ mode: 'query', rail: 'crypto-native', assetId: 'USDT' });
    const clash = buildDefineBody(form({ rail: 'crypto-native', ownerType: 'user' }));
    expect(!clash.ok && clash.why).toContain('Rail boundary names its own accounts');
    const view = controlView({ accountSet: { mode: 'query', rail: 'crypto-native', assetId: 'USDT' } });
    expect(formFromControl(view).rail).toBe('crypto-native');
    expect(describeAccountSet(view)).toContain('boundary of rail crypto-native');
  });
  it('a schedule needs its minute and hour, a threshold needs its bound, and a pair must be ASSET=amount', () => {
    expect(buildDefineBody(form({ cadence: 'daily', minute: '5' }))).toMatchObject({ ok: false });
    expect(buildDefineBody(form({ cadence: 'hourly' }))).toMatchObject({ ok: false });
    expect(buildDefineBody(form({ thresholdByAsset: 'USDT=1' }))).toMatchObject({ ok: false });
    expect(buildDefineBody(form({ toleranceByAsset: 'USDT 1' }))).toMatchObject({ ok: false });
    expect(buildDefineBody(form({ toleranceDefault: '-1' }))).toMatchObject({ ok: false });
    expect(buildDefineBody(form({ reason: 'too short' }))).toMatchObject({ ok: false });
  });
  it('named accounts are lower-cased ids', () => {
    const id = '7C1D2E3F-1111-4222-8333-444455556666';
    const built = buildDefineBody(form({ accountMode: 'explicit', accountIds: `${id}\n` }));
    expect(built.ok && built.body.accountSet).toEqual({ mode: 'explicit', accountIds: [id.toLowerCase()] });
  });
});

describe('update body from what svc-ledger holds', () => {
  it('a control read back and saved unchanged sends the same policy', () => {
    const view = controlView();
    const built = buildUpdateBody(view, { ...formFromControl(view), reason: 'LOCAL TEST change the explanation' });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.body).toMatchObject({
      controlId: CONTROL_ID,
      explanation: 'TEST USDT float floor',
      labels: ['test'],
      schedule: { cadence: 'daily', hour: 6, minute: 30 },
      severity: 'warning',
      tolerance: { default: '0' },
      accountSet: { mode: 'query', assetId: 'USDT' },
      threshold: { bound: 'min', byAsset: { USDT: '1' } },
    });
    expect(built.body).not.toHaveProperty('margin');
  });
  it('a set value blanked in the form is refused, since svc-ledger would keep it; explanation and labels can be emptied', () => {
    const view = controlView({ margin: { status: 'set', value: '30' } });
    const reason = 'LOCAL TEST change the control';
    const blanked = buildUpdateBody(view, { ...formFromControl(view), margin: '', toleranceDefault: '', reason });
    expect(blanked).toMatchObject({ ok: false });
    expect(!blanked.ok && blanked.why).toContain('tolerance, margin');
    const emptied = buildUpdateBody(view, { ...formFromControl(view), explanation: '', labels: '', reason });
    expect(emptied.ok && emptied.body).toMatchObject({ explanation: '', labels: [] });
  });
});

describe('a run instant and margin as svc-ledger signs them', () => {
  it('blank runs now; a typed UTC time becomes the ISO text svc-ledger hashes', () => {
    expect(runInstant('')).toBe('now');
    expect(runInstant('2026-10-23T06:30')).toBe('2026-10-23T06:30:00.000Z');
    expect(runInstant('2026-10-23T06:30:15')).toBe('2026-10-23T06:30:15.000Z');
    expect(runInstant('yesterday')).toBeNull();
    expect(runInstant('2026-13-40T06:30')).toBeNull();
    expect(runInstant('2026-02-30T00:00')).toBeNull();
    expect(runInstant('2026-10-23T24:00')).toBeNull();
  });
  it('a run now has no margin; a past run takes the typed margin, else the control’s, else none (ops.control_margin_unset)', () => {
    const past = '2026-10-23T06:30:00.000Z';
    expect(runMargin('now', '30', controlView())).toBe('unset');
    expect(runMargin(past, '0', controlView())).toBe('0');
    expect(runMargin(past, '', controlView({ margin: { status: 'set', value: '120' } }))).toBe('120');
    expect(runMargin(past, '', controlView())).toBeNull();
    expect(runMargin(past, '-5', controlView())).toBeNull();
  });
});

describe('pause, resume and retire', () => {
  const REASON_LC = 'LOCAL TEST pause while the rail is down';
  it('a move travels alone, and only with the two-founder approval it spends', () => {
    const base = { controlId: CONTROL_ID, reason: REASON_LC, lifecycle: 'pause' } as const;
    expect(updateReconciliationControlInputSchema.safeParse({ ...base, approvalId: 'a', operationId: 'o' }).success).toBe(true);
    expect(updateReconciliationControlInputSchema.safeParse(base).success).toBe(false);
    expect(updateReconciliationControlInputSchema.safeParse({ ...base, approvalId: 'a', operationId: 'o', activate: true }).success).toBe(
      false,
    );
    expect(
      updateReconciliationControlInputSchema.safeParse({ ...base, approvalId: 'a', operationId: 'o', severity: undefined }).success,
    ).toBe(true);
    expect(
      updateReconciliationControlInputSchema.safeParse({ controlId: CONTROL_ID, reason: REASON_LC, severity: 'info', approvalId: 'a' })
        .success,
    ).toBe(false);
  });
});

describe('a run over the venue and partner reports', () => {
  it('sends the venue and partner ids as the account set, and refuses them beside a rail', () => {
    const form = {
      ...emptyControlForm(),
      template: 'outside_balance' as const,
      reportVenue: 'ltv-1',
      reportPartner: 'ltp-1',
      reason: 'LOCAL TEST reports control',
    };
    const built = buildDefineBody(form);
    expect(built.ok && built.body.accountSet).toEqual({ mode: 'query', reports: { venue: 'ltv-1', partner: 'ltp-1' } });
    const clash = buildDefineBody({ ...form, rail: 'crypto-native' });
    expect(clash.ok).toBe(false);
    expect(!clash.ok && clash.why).toMatch(/Venue and partner reports name their own accounts/);
  });
});
