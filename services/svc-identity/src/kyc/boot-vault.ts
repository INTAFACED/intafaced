import type { Sql } from 'postgres';
import { parseKycDocKey } from './document-crypto.js';
import { KycDocumentError, KycDocumentStore, type KycDocumentVault } from './document-store.js';
import {
  bindProviderRefToDocument,
  documentReviews,
  type BindProviderRefInput,
  type BindProviderRefResult,
  type DocumentReview,
} from './provider-ref-bind.js';

export type KycVaultBoot = {
  kycDocs: KycDocumentVault;
  bindKycProviderRef: (input: BindProviderRefInput) => Promise<BindProviderRefResult>;
  kycDocumentReviews: (userId: string, documentIds: readonly string[]) => Promise<Map<string, DocumentReview>>;
};

export const KYC_VAULT_UNWIRED = 'kyc_doc.unwired';

export const SIGN_UP_NEEDS_KYC_KEY =
  'IDENTITY_KYC_DOC_KEY is required in prod and staging while REGISTRATION_OPEN is on: without it nobody who signs up can ever trade';

/** A new person's birth date is kept under this key, and their checks for trading read it. Blank, people sign up and stay shut out. */
export function assertSignUpCanLeadToTrading(env: {
  APP_ENV?: string | undefined;
  IDENTITY_KYC_DOC_KEY: string;
  REGISTRATION_OPEN?: boolean | undefined;
}): void {
  if (env.APP_ENV !== 'prod' && env.APP_ENV !== 'staging') return;
  if (env.REGISTRATION_OPEN && !parseKycDocKey(env.IDENTITY_KYC_DOC_KEY)) throw new Error(SIGN_UP_NEEDS_KYC_KEY);
}

function keyMaterialPresent(keyMaterial: string | undefined): boolean {
  return Boolean(keyMaterial?.trim());
}

export function bootKycVault(sql: Sql, keyMaterial: string | undefined): KycVaultBoot | null {
  const parsed = parseKycDocKey(keyMaterial);
  if (keyMaterialPresent(keyMaterial) && !parsed) {
    throw new KycDocumentError('IDENTITY_KYC_DOC_KEY is set but is not a 32-byte key (base64 or hex)', 'kyc_doc.key_missing');
  }
  if (!parsed) return null;
  const kycDocs = new KycDocumentStore(sql, keyMaterial);
  return {
    kycDocs,
    bindKycProviderRef: (input) => bindProviderRefToDocument(sql, kycDocs, input),
    kycDocumentReviews: (userId, documentIds) => documentReviews(sql, userId, documentIds),
  };
}
