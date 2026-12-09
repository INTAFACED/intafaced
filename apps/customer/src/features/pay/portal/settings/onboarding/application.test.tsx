import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import type { PortalApi } from '../../api';
import type { MerchantRecord } from '../../schemas';
import { noop, ready } from '../account/testing';
import { applicationCopy } from './application-copy';
import type { Answers, Application, Checklist, EntityType } from './application-api';
import { type ApplicationViewProps } from './Application';

// TEST DATA ONLY: the types, documents and roles stand in for what INTAFACED publishes.
const merchant: MerchantRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  mode: 'gateway',
  status: 'pending',
  kybStatus: 'none',
  kybRef: null,
  feeBps: 150,
};
const company: EntityType = {
  entityType: 'private_company',
  documentKeys: ['certificate_of_incorporation', 'proof_of_address'],
  peopleRoles: ['director', 'beneficial_owner'],
  questionnaireKeys: ['source_of_funds'],
  countries: ['DE', 'GB'],
};
const soleTrader: EntityType = {
  entityType: 'sole_proprietorship',
  documentKeys: ['proof_of_identity'],
  peopleRoles: ['proprietor'],
  questionnaireKeys: [],
  countries: ['DE'],
};
const SECTIONS = ['company_details', 'people', 'owners', 'documents', 'questionnaires'] as const;
const application = (
  patch: Partial<Application> = {},
  required: readonly string[] = ['company_details', 'people', 'documents', 'questionnaires'],
) => {
  const base: Application = {
    applicationId: 'ab000001-0000-4000-8000-000000000001',
    merchantId: merchant.id,
    entityType: 'private_company',
    country: 'DE',
    state: 'draft',
    sections: SECTIONS.map((section) => ({
      section,
      state: section === 'company_details' ? 'complete' : 'empty',
      version: section === 'company_details' ? 1 : 0,
      required: required.includes(section),
      data: (section === 'company_details' ? { legal_name: 'TEST Shop GmbH', registered_address: '1 Test Street' } : {}) as Answers,
      updatedAt: null,
    })),
    missing: ['people', 'documents', 'questionnaires'],
    kybRef: null,
    submittedAt: null,
    startedAt: '2026-10-24T06:00:00.000Z',
    dueAt: '2026-11-23T06:00:00.000Z',
  };
  return { ...base, ...patch };
};
const RULES = { maxBytes: 5 * 1024 * 1024, contentTypes: ['application/pdf', 'image/png'] };
const checklist = (rows: Checklist['rows'], rules: Checklist['uploadRules'] = RULES): Checklist => ({
  applicationId: 'ab000001-0000-4000-8000-000000000001',
  uploadRules: rules,
  rows,
  vendorCheck: { status: 'not_connected', notConnected: 'vendor.kyc' },
});
const base: ApplicationViewProps = {
  portal: {} as PortalApi,
  merchant,
  kybStatus: 'none',
  kybRef: null,
  types: ready([company, soleTrader]),
  application: ready(application()),
  checklist: ready(
    checklist([
      { key: 'certificate_of_incorporation', state: 'missing', rejectionReason: null, document: null },
      { key: 'proof_of_address', state: 'missing', rejectionReason: null, document: null },
    ]),
  ),
  onChanged: noop,
  reloadDocuments: noop,
  onSubmitted: noop,
  retry: noop,
  generation: 0,
};

describe('a file the HTTP body limit refuses', () => {
  it('reads as too large, not as a bare refusal', async () => {
    const { sizedOut } = await import('./application-refusals');
    const { refusalText } = await import('../../refusal');
    const refused = sizedOut({
      ok: false,
      reason: 'error',
      message: 'Request body is too large',
      code: 'edge.body_too_large',
      status: 413,
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refusalText(refused)).toBe(applicationCopy.t('rTooLarge'));
    const other = sizedOut({ ok: false, reason: 'error', message: 'x', code: 'edge.request_invalid', status: 400 });
    expect(other).toMatchObject({ code: 'edge.request_invalid' });
  });
});
