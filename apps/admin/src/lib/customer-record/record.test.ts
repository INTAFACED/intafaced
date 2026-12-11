import { describe, expect, it } from 'vitest';
import { kycCasesRead, tabPlan } from './record';

const USER = '0b6f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';

describe('what each tab reads', () => {
  it('a verification case row carries the two-founder approve (kyc.approve), on the documents tab and the case page', () => {
    expect(tabPlan('documents', USER).reads.find((r) => r.id === 'identity.kyc-cases')?.rowAction).toBe('identity.kyc.approve');
    expect(kycCasesRead(USER, USER).rowAction).toBe('identity.kyc.approve');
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
