import { z } from 'zod';
import type { ApiResult } from '../../shared/api';
import { subaccount } from '@intafaced/contracts/customer-account-subaccount-guards';
import { subaccountRecord } from './subaccount-guards-stored';
export type Subaccount = z.infer<typeof subaccount>;
export const KIND_KEYS: Readonly<Record<Subaccount['kind'], string>> = {
  standard: 'kindStandard',
  managed: 'kindManaged',
  derivatives: 'kindDerivatives',
  spot: 'kindSpot',
};
export function subaccountsIn(limit: number) {
  return z
    .array(subaccount)
    .max(limit)
    .refine(
      (rows) =>
        new Set(rows.map((row) => row.id)).size === rows.length &&
        rows.every((row, i) => i === 0 || Date.parse(rows[i - 1]!.createdAt) >= Date.parse(row.createdAt)),
    );
}
export type SubaccountKind = 'create';
export type SubaccountRecord = z.infer<typeof subaccountRecord>;
export type SubaccountJournal = { records: SubaccountRecord[]; failed: boolean };
export const subaccountKey = (owner: string) => 'intafaced.customer.subaccounts.v1:' + owner;
export const subaccountLock = (owner: string) => 'customer-subaccounts:' + owner;
const recordsSchema = z
  .array(subaccountRecord)
  .max(201)
  .refine((records) => new Set(records.map((row) => row.requestId)).size === records.length && records.length <= 1);
export function readSubaccounts(owner: string): SubaccountJournal {
  try {
    const text = localStorage.getItem(subaccountKey(owner));
    if (text === null) return { records: [], failed: false };
    const parsed = recordsSchema.safeParse(JSON.parse(text));
    return parsed.success && parsed.data.every((row) => row.owner === owner)
      ? { records: parsed.data, failed: false }
      : { records: [], failed: true };
  } catch {
    return { records: [], failed: true };
  }
}
function writeSubaccounts(owner: string, records: SubaccountRecord[]): boolean {
  const parsed = recordsSchema.safeParse(records);
  if (!parsed.success || parsed.data.some((row) => row.owner !== owner)) return false;
  try {
    if (records.length) localStorage.setItem(subaccountKey(owner), JSON.stringify(parsed.data));
    else localStorage.removeItem(subaccountKey(owner));
    const actual = readSubaccounts(owner);
    return !actual.failed && JSON.stringify(actual.records) === JSON.stringify(parsed.data);
  } catch {
    return false;
  }
}
export function subaccountBlocked(journal: SubaccountJournal, kind: SubaccountKind) {
  return journal.failed || journal.records.some((row) => row.kind === kind);
}
export function saveSubaccount(record: SubaccountRecord): boolean {
  const current = readSubaccounts(record.owner);
  if (subaccountBlocked(current, record.kind)) return false;
  return writeSubaccounts(record.owner, [...current.records, record]);
}
export function finishSubaccount(original: SubaccountRecord): boolean {
  const current = readSubaccounts(original.owner);
  const found = current.records.find((row) => row.requestId === original.requestId);
  if (
    current.failed ||
    !found ||
    found.owner !== original.owner ||
    found.requestId !== original.requestId ||
    found.kind !== original.kind ||
    found.createdAt !== original.createdAt
  )
    return false;
  return writeSubaccounts(
    original.owner,
    current.records.filter((row) => row.requestId !== original.requestId),
  );
}
const CREATE_REFUSALS = new Map<string, CreateRefusalKey>([
  ['auth.person_session_required', 'refusedDelegated'],
  ['auth.not_found', 'refusedNotFound'],
  ['auth.account_frozen', 'refusedFrozen'],
  ['auth.sub_account_cap_unset', 'refusedCapUnset'],
  ['auth.sub_account_limit', 'refusedLimit'],
]);
export type CreateRefusalKey = 'refusedDelegated' | 'refusedNotFound' | 'refusedFrozen' | 'refusedCapUnset' | 'refusedLimit';

export function createRefusalKey(answer: ApiResult<unknown>): CreateRefusalKey | undefined {
  if (answer.ok || answer.reason === 'uncertain' || !answer.code) return undefined;
  if (answer.status === undefined || answer.status < 400 || answer.status > 499) return undefined;
  return CREATE_REFUSALS.get(answer.code);
}

export function isCreateRefusal(answer: ApiResult<unknown>): boolean {
  if (createRefusalKey(answer)) return true;
  if (answer.ok || answer.status !== 500 || answer.reason !== 'uncertain' || answer.messageCopy) return false;
  switch (answer.code) {
    case 'auth.not_found':
      return answer.message === 'User not found';
    case 'auth.account_frozen':
      return /^Account is (frozen|closed)$/.test(answer.message);
    case 'auth.sub_account_cap_unset':
      return answer.message === 'IDENTITY_MAX_SUB_ACCOUNTS is unset — owner must publish a live-partition cap';
    case 'auth.sub_account_limit':
      return /^Sub-account limit reached \([1-9][0-9]*\)\. Retire a live partition or raise IDENTITY_MAX_SUB_ACCOUNTS\.$/.test(
        answer.message,
      );
    default:
      return false;
  }
}
