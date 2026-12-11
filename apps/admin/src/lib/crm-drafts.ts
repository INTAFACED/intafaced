import { isEnquiryId, isUuid } from './crm-return';

const DRAFT_KEY_PREFIX = 'intafaced.crm.draft.v1:';
const RESUME_KEY = 'intafaced.crm.resume.v1';
const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export type DraftValues = {
  note: string;
  reason: string;
  evidence: string;
  newOwner: string;
  newStage: string;
  actionDescription: string;
  actionDue: string;
  editDescription: string;
  editDue: string;
  disposition: string;
  messageKind: string;
  messageText: string;
  messageReason: string;
};
export type DraftBaseline = Pick<DraftValues, 'newOwner' | 'newStage' | 'actionDescription' | 'actionDue'>;

const DISPOSITIONS = ['proceeded', 'declined', 'withdrawn', 'waitlisted', 'duplicate'];
const MESSAGE_KINDS = ['information_request', 'follow_up', 'call_invitation'];
const STAGES = ['new', 'qualified', 'diligence', 'terms', 'invited', 'onboarding', 'closed'];
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const LIMITS: Record<keyof DraftValues, number> = {
  note: 2000,
  reason: 500,
  evidence: 256,
  newOwner: 36,
  newStage: 16,
  actionDescription: 160,
  actionDue: 16,
  editDescription: 160,
  editDue: 16,
  disposition: 16,
  messageKind: 24,
  messageText: 2000,
  messageReason: 500,
};
const KEYS = Object.keys(LIMITS) as Array<keyof DraftValues>;

export const emptyDraftValues = (baseline: DraftBaseline): DraftValues => ({
  note: '',
  reason: '',
  evidence: '',
  newOwner: baseline.newOwner,
  newStage: baseline.newStage,
  actionDescription: baseline.actionDescription,
  actionDue: baseline.actionDue,
  editDescription: baseline.actionDescription,
  editDue: baseline.actionDue,
  disposition: 'proceeded',
  messageKind: 'information_request',
  messageText: '',
  messageReason: '',
});

export function keptDraft(values: DraftValues, baseline: DraftBaseline): Partial<DraftValues> | null {
  const kept: Partial<DraftValues> = {};
  for (const key of ['note', 'reason', 'evidence', 'messageText', 'messageReason'] as const)
    if (values[key].trim()) kept[key] = values[key];
  if (kept.messageText || kept.messageReason) kept.messageKind = values.messageKind;
  if (values.newOwner && values.newOwner !== baseline.newOwner) kept.newOwner = values.newOwner;
  if (values.newStage !== baseline.newStage) {
    kept.newStage = values.newStage;
    if (values.newStage === 'closed' && values.disposition !== 'proceeded') kept.disposition = values.disposition;
  }
  if (values.actionDescription.trim() !== baseline.actionDescription) kept.actionDescription = values.actionDescription;
  if (values.actionDue !== baseline.actionDue) kept.actionDue = values.actionDue;
  if (values.editDescription.trim() !== baseline.actionDescription) kept.editDescription = values.editDescription;
  if (values.editDue !== baseline.actionDue) kept.editDue = values.editDue;
  return Object.keys(kept).length ? kept : null;
}

export function applyDraft(base: DraftValues, kept: Partial<DraftValues>, stageFits: (stage: string) => boolean): DraftValues {
  const next = { ...base, ...kept };
  if (kept.newStage !== undefined && !stageFits(kept.newStage)) {
    next.newStage = base.newStage;
    next.disposition = base.disposition;
  }
  return next;
}

function sanitiseDraft(raw: unknown): Partial<DraftValues> {
  const clean: Partial<DraftValues> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
  const row = raw as Record<string, unknown>;
  for (const key of KEYS) {
    const value = row[key];
    if (typeof value !== 'string' || value.length > LIMITS[key]) continue;
    if (key === 'newOwner' && !isUuid(value)) continue;
    if (key === 'newStage' && !STAGES.includes(value)) continue;
    if (key === 'disposition' && !DISPOSITIONS.includes(value)) continue;
    if (key === 'messageKind' && !MESSAGE_KINDS.includes(value)) continue;
    if ((key === 'actionDue' || key === 'editDue') && value !== '' && !LOCAL_DATE.test(value)) continue;
    clean[key] = value;
  }
  return clean;
}

export type StoredDraft = { enquiryId: string; revision: number; fields: Partial<DraftValues> };
type Envelope = { v: 1; enquiryId: string; userId: string | null; revision: number; savedAt: number; fields: Partial<DraftValues> };
export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

const keyFor = (enquiryId: string) => `${DRAFT_KEY_PREFIX}${enquiryId}`;

export function browserDraftStorage(): DraftStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveDraft(
  storage: DraftStorage | null,
  input: { enquiryId: string; userId: string; revision: number; fields: Partial<DraftValues> },
  now = Date.now(),
): void {
  if (!storage || !isEnquiryId(input.enquiryId) || !input.userId) return;
  const envelope: Envelope = {
    v: 1,
    enquiryId: input.enquiryId,
    userId: input.userId,
    revision: input.revision,
    savedAt: now,
    fields: sanitiseDraft(input.fields),
  };
  try {
    storage.setItem(keyFor(input.enquiryId), JSON.stringify(envelope));
    storage.setItem(RESUME_KEY, JSON.stringify({ enquiryId: input.enquiryId, userId: input.userId }));
  } catch {
  }
}

export function clearDraft(storage: DraftStorage | null, enquiryId: string): void {
  if (!storage) return;
  try {
    storage.removeItem(keyFor(enquiryId));
    if (readPointer(storage)?.enquiryId === enquiryId) storage.removeItem(RESUME_KEY);
  } catch {
  }
}

export function clearAllDrafts(storage: DraftStorage | null): void {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(DRAFT_KEY_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
    storage.removeItem(RESUME_KEY);
  } catch {
  }
}

export function loadDraft(
  storage: DraftStorage | null,
  enquiryId: string,
  userId: string | null | undefined,
  now = Date.now(),
): StoredDraft | null {
  if (!storage || !isEnquiryId(enquiryId)) return null;
  try {
    const text = storage.getItem(keyFor(enquiryId));
    if (text === null) return null;
    const value = JSON.parse(text) as Partial<Envelope> | null;
    const fresh =
      value !== null &&
      typeof value === 'object' &&
      value.v === 1 &&
      value.enquiryId === enquiryId &&
      typeof value.savedAt === 'number' &&
      now - value.savedAt <= DRAFT_MAX_AGE_MS &&
      value.savedAt - now < 60_000 &&
      typeof value.revision === 'number' &&
      Boolean(userId) &&
      value.userId === userId;
    const fields = fresh ? sanitiseDraft(value.fields) : {};
    if (!fresh || !Object.keys(fields).length) {
      clearDraft(storage, enquiryId);
      return null;
    }
    return { enquiryId, revision: value.revision as number, fields };
  } catch {
    clearDraft(storage, enquiryId);
    return null;
  }
}

type Pointer = { enquiryId: string; userId: string };
function readPointer(storage: DraftStorage): Pointer | null {
  const text = storage.getItem(RESUME_KEY);
  if (text === null) return null;
  try {
    const value = JSON.parse(text) as Partial<Pointer> | null;
    if (value && typeof value === 'object' && isEnquiryId(value.enquiryId) && typeof value.userId === 'string' && value.userId)
      return { enquiryId: value.enquiryId, userId: value.userId };
  } catch {
  }
  return null;
}

export function keptEnquiryId(storage: DraftStorage | null, userId: string | null | undefined): string | null {
  if (!storage || !userId) return null;
  try {
    const pointer = readPointer(storage);
    return pointer && pointer.userId === userId ? pointer.enquiryId : null;
  } catch {
    return null;
  }
}
