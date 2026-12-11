import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SUPPORT_DESK_ACCOUNT_STATE } from '@intafaced/contracts/support-desk-procedures';
import { TRADE_ACCOUNT_CONTROLS_HISTORY } from '@intafaced/contracts/trade-account-controls-procedures';
import { IDENTITY_KYC_LIST_DOCUMENTS } from '@intafaced/contracts/identity-kyc-procedures';
import { readData } from '@/lib/ops-desk';
import { CUSTOMER_TABS, kycCasesRead, tabPlan } from './record';

const USER = '0b6f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const service = (path: string) => readFileSync(fileURLToPath(new URL(`../../../../../services/${path}`, import.meta.url)), 'utf8');
const bankQuery = (path: string) =>
  readFileSync(fileURLToPath(new URL('../../../../../crates/svc-bank/src/door/calls.rs', import.meta.url)), 'utf8').includes(
    `path: "${path}",\n        kind: Kind::Query,`,
  );


describe('what each tab reads', () => {
  it('a verification case row carries the two-founder approve (kyc.approve), on the documents tab and the case page', () => {
    expect(tabPlan('documents', USER).reads.find((r) => r.id === 'identity.kyc-cases')?.rowAction).toBe('identity.kyc.approve');
    expect(kycCasesRead(USER, USER).rowAction).toBe('identity.kyc.approve');
  });
  it('names procedures the owning services serve today', () => {
    expect(bankQuery('ops.customerBalances')).toBe(true);
    expect(service('svc-support/src/router.ts')).toContain('accountState: mountRecord(\n      SUPPORT_DESK_ACCOUNT_STATE,');
    expect(SUPPORT_DESK_ACCOUNT_STATE.input.safeParse({ ticketId: USER, userId: USER }).success).toBe(false);
    expect(service('svc-trade/src/controls/router.ts')).toMatch(/history: mountRecord\(\s*TRADE_ACCOUNT_CONTROLS_HISTORY,/);
    expect(TRADE_ACCOUNT_CONTROLS_HISTORY.access).toEqual({ caller: 'signedIn' });
    expect(service('svc-identity/src/router.ts')).toMatch(/listDocuments: mountRecord\(\s*IDENTITY_KYC_LIST_DOCUMENTS,/);
    expect(IDENTITY_KYC_LIST_DOCUMENTS.access).toEqual({ caller: 'scope', scope: 'admin:compliance' });
    expect(Object.keys(IDENTITY_KYC_LIST_DOCUMENTS.input.shape)).toEqual(['userId', 'limit']);
    for (const limit of [undefined, 0, 201])
      expect(IDENTITY_KYC_LIST_DOCUMENTS.input.safeParse({ userId: USER, limit }).success).toBe(false);
    expect(IDENTITY_KYC_LIST_DOCUMENTS.input.safeParse({ userId: USER, limit: 200 }).success).toBe(true);
    for (const field of Object.keys(IDENTITY_KYC_LIST_DOCUMENTS.output.element.shape)) expect(field).not.toMatch(/bytes|ciphertext/i);
    const allowlist = service('svc-pay/src/withdrawals/allowlist/router.ts');
    expect(allowlist).toMatch(/\bmode: founder/);
    expect(allowlist).toMatch(/\bpolicy: founder/);
    expect(service('svc-pay/src/namespaces/founder-admin.ts')).toContain('allowlist: createAllowlistFounderRouter');
    expect(bankQuery('ops.customerTransfers')).toBe(true);
    expect(service('svc-trade/src/admin/router.ts')).toContain('customerOrders: operator');
    expect(tabPlan('pay', USER).reads.map((r) => [r.module, r.procedure])).toEqual([
      ['bank', 'ops.customerTransfers'],
      ['pay', 'founderAdmin.allowlist.mode'],
      ['pay', 'founderAdmin.allowlist.policy'],
    ]);
  });
  it('reads a trading history row and the allowlist settings as the services send them', () => {
    const [, venueOrders, history] = tabPlan('trade', USER).reads;
    const venueOrder = {
      owner: '0x00000000000000000000000000000000000000aa',
      subAccount: null,
      venueClientOrderId: null,
      venueOrderId: '7',
      symbol: 'TEST-USDC',
      side: 'buy',
      type: 'limit',
      status: 'open',
      amount: '1',
      filled: '0',
      price: '10',
      averagePrice: null,
      placedAt: '2026-10-22T23:00:00.000Z',
    };
    expect(readData(venueOrders!, { orders: [venueOrder] })).toMatchObject({ shape: 'list', rows: [{}] });
    expect(readData(venueOrders!, { orders: [] })).toMatchObject({ shape: 'list', rows: [] });
    const row = {
      auditId: USER,
      requestId: USER,
      target: { area: 'trading', userId: USER },
      action: 'restrict',
      reason: 'TEST',
      occurredAt: '2026-10-22T23:00:00.000Z',
      actorUserId: USER,
      before: { target: { area: 'trading', userId: USER }, version: '0', restricted: false },
      after: { target: { area: 'trading', userId: USER }, version: '1', restricted: true },
      outcome: 'changed',
      changed: true,
    };
    expect(readData(history!, [row])).toMatchObject({ shape: 'list', rows: [{ id: USER }] });
    expect(readData(history!, [])).toMatchObject({ shape: 'list', rows: [] });
    const [, mode, policy] = tabPlan('pay', USER).reads;
    expect(readData(mode!, { userId: USER, enabled: false, setAt: null })).toMatchObject({ shape: 'record' });
    expect(readData(policy!, { userId: USER, enabled: false, assetId: null, maxAmount: null, setAt: null })).toMatchObject({
      shape: 'record',
    });
    expect(readData(mode!, null)).toBeNull();
  });
});





describe('a tab whose staff area the person may not read is denied (J-ops-console-02 #3)', () => {
  it('a founder reads every tab; TEST support staff are denied the cards tab only', async () => {
    const { CUSTOMER_TABS, mayReadTab } = await import('./tabs');
    for (const tab of CUSTOMER_TABS) expect(mayReadTab({ kind: 'founder' }, tab)).toBe(true);
    const support = { kind: 'staff', readAreas: ['accounts', 'payments', 'trading', 'documents'] } as const;
    expect(CUSTOMER_TABS.filter((tab) => !mayReadTab(support, tab))).toEqual(['cards']);
    expect(CUSTOMER_TABS.filter((tab) => mayReadTab({ kind: 'staff', readAreas: [] }, tab))).toEqual([]);
  });
});

describe('the KYC case detail reads its own case and only its verification’s documents (J-ops-console-02 #5)', () => {
  it('filters the same reads by case id and by verification id, with the same document action', async () => {
    const { identityDocumentsRead, kycCasesRead } = await import('./record');
    const one = kycCasesRead(USER, 'c-1');
    expect(one).toMatchObject({ id: 'identity.kyc-case', procedure: 'kyc.historyFor', rowsWhere: { key: 'id', equals: 'c-1' } });
    expect(kycCasesRead(USER).rowsWhere).toBeUndefined();
    const docs = identityDocumentsRead(USER, 'r-1');
    expect(docs).toMatchObject({
      id: 'identity.documents',
      procedure: 'kyc.listDocuments',
      rowAction: 'identity.kyc_document.open',
      rowsWhere: { key: 'reviewRecordId', equals: 'r-1' },
    });
    expect(identityDocumentsRead(USER).rowsWhere).toBeUndefined();
  });
});

