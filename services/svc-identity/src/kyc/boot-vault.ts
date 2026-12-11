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
