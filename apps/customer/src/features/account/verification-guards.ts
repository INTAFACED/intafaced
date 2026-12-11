import { z } from 'zod';
import type { ApiResult } from '../../shared/api';
import { verificationRecord, verificationStatusSchema } from '@intafaced/contracts/customer-account-verification-guards';
import { verificationOriginal } from './verification-guards-stored';
export const requestedTier = z.enum(['basic', 'full', 'institutional']);
export type RequestedTier = z.infer<typeof requestedTier>;
export type VerificationRecord = z.infer<typeof verificationRecord>;
export type VerificationStatus = z.output<ReturnType<typeof verificationStatus>>;
export function verificationStatus(owner: string, limit: number) {
  return verificationStatusSchema.refine(
    (value) =>
      value.records.length <= limit &&
      new Set(value.records.map((row) => row.id)).size === value.records.length &&
      value.records.every(
        (row, index) =>
          row.userId === owner && (index === 0 || Date.parse(value.records[index - 1]!.createdAt) >= Date.parse(row.createdAt)),
      ),
  );
}
export function verificationReply(owner: string, tier: RequestedTier) {
  const order = { none: 0, basic: 1, full: 2, institutional: 3 };
  return verificationRecord.refine(
    (row) =>
      row.userId === owner &&
      ((row.status === 'pending' && row.tier === tier) ||
        (row.status === 'approved' &&
          order[row.tier] >= order[tier] &&
          (row.expiresAt === null || Date.parse(row.expiresAt) > Date.now()))),
  );
}
export type VerificationOriginal = z.infer<typeof verificationOriginal>;
export type VerificationJournal = { records: VerificationOriginal[]; failed: boolean };
const journalSchema = z
  .array(verificationOriginal)
  .max(200)
  .refine((rows) => new Set(rows.map((row) => row.requestId)).size === rows.length);
export const verificationKey = (owner: string) => 'intafaced.customer.verification.v1:' + owner;
export const verificationLock = (owner: string) => 'customer-verification:' + owner;
export function readVerification(owner: string): VerificationJournal {
  try {
    const text = localStorage.getItem(verificationKey(owner));
    if (text === null) return { records: [], failed: false };
    const parsed = journalSchema.safeParse(JSON.parse(text));
    return parsed.success && parsed.data.every((row) => row.owner === owner)
      ? { records: parsed.data, failed: false }
      : { records: [], failed: true };
  } catch {
    return { records: [], failed: true };
  }
}
function writeVerification(owner: string, records: VerificationOriginal[]) {
  const parsed = journalSchema.safeParse(records);
  if (!parsed.success || parsed.data.some((row) => row.owner !== owner)) return false;
  try {
    if (records.length) localStorage.setItem(verificationKey(owner), JSON.stringify(parsed.data));
    else localStorage.removeItem(verificationKey(owner));
    const actual = readVerification(owner);
    return !actual.failed && JSON.stringify(actual.records) === JSON.stringify(parsed.data);
  } catch {
    return false;
  }
}
export const verificationBlocked = (journal: VerificationJournal) => journal.failed || journal.records.length > 0;
export function saveVerification(original: VerificationOriginal) {
  const current = readVerification(original.owner);
  return !verificationBlocked(current) && writeVerification(original.owner, [...current.records, original]);
}
export function finishVerification(original: VerificationOriginal) {
  const current = readVerification(original.owner);
  const found = current.records.find((row) => row.requestId === original.requestId);
  if (current.failed || !found || found.owner !== original.owner || found.kind !== original.kind || found.createdAt !== original.createdAt)
    return false;
  return writeVerification(
    original.owner,
    current.records.filter((row) => row.requestId !== original.requestId),
  );
}
export function verificationRefused(answer: ApiResult<unknown>) {
  if (answer.ok) return false;
  if (answer.status === 429 && answer.code === 'kyc.attempts_exhausted') return true;
  if (answer.status === 409 && answer.code === 'kyc.capability_inactive') return true;
  return answer.status === 404 && answer.reason === 'not_mounted' && answer.code === 'auth.not_found' && !answer.messageCopy;
}

export function bankStepsOpen(pressed: boolean, search: string, profile: { draft: { recordId?: string | null } | null } | null): boolean {
  if (pressed) return true;
  if (new URLSearchParams(search).has('handoff')) return true;
  return Boolean(profile?.draft && !profile.draft.recordId);
}
