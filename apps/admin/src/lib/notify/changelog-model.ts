import { CHANGELOG_AREAS } from '@intafaced/contracts/notify-call-schemas';
import { isRecord } from '@intafaced/contracts/guards';
import type { Part } from '@/lib/part';
import type { PublishApproval } from './incidents-model';

export type ChangelogArea = (typeof CHANGELOG_AREAS)[number];
export const AREAS: readonly ChangelogArea[] = CHANGELOG_AREAS;

export const AREA_LABEL: Record<ChangelogArea, string> = {
  trading: 'Trading',
  market_data: 'Market data',
  account: 'Account',
  wallet: 'Wallet',
  payments: 'Payments',
  webhooks: 'Webhooks',
  websocket: 'WebSocket',
  fix: 'FIX',
  authentication: 'Authentication',
};

const isArea = (v: unknown): v is ChangelogArea => typeof v === 'string' && (AREAS as readonly string[]).includes(v);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: string): boolean => DAY.test(v) && new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) === v;

export interface ChangelogEntry {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly status: 'draft' | 'published';
  readonly publishedAt: string | null;
  readonly area: ChangelogArea | null;
  readonly breaking: boolean;
  readonly addedOn: string | null;
  readonly releaseOn: string | null;
  readonly migrationNote: string | null;
  readonly authorId: string;
  readonly createdAt: string;
}

export interface ChangelogDeskView {
  readonly entries: Part<readonly ChangelogEntry[]>;
  readonly approvals: Part<readonly PublishApproval[]>;
  readonly me: string;
  readonly asOf: string;
}

const strOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const NO_FIELDS = { area: null, breaking: false, addedOn: null, releaseOn: null, migrationNote: null } as const;

export function readChangelogEntries(raw: unknown): ChangelogEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ChangelogEntry[] = [];
  for (const n of raw) {
    if (
      !isRecord(n) ||
      n.kind !== 'changelog' ||
      typeof n.id !== 'string' ||
      typeof n.title !== 'string' ||
      typeof n.body !== 'string' ||
      (n.status !== 'draft' && n.status !== 'published') ||
      !strOrNull(n.publishedAt) ||
      typeof n.authorId !== 'string' ||
      typeof n.createdAt !== 'string'
    )
      return null;
    const c = n.changelog === null || n.changelog === undefined ? NO_FIELDS : n.changelog;
    if (!isRecord(c)) return null;
    const area = c.area === null ? null : isArea(c.area) ? c.area : undefined;
    if (
      area === undefined ||
      typeof c.breaking !== 'boolean' ||
      !strOrNull(c.addedOn) ||
      !strOrNull(c.releaseOn) ||
      !strOrNull(c.migrationNote)
    )
      return null;
    out.push({
      id: n.id,
      title: n.title,
      body: n.body,
      status: n.status,
      publishedAt: n.publishedAt,
      area,
      breaking: c.breaking,
      addedOn: c.addedOn,
      releaseOn: c.releaseOn,
      migrationNote: c.migrationNote,
      authorId: n.authorId,
      createdAt: n.createdAt,
    });
  }
  return out;
}

export function readEntryViews(raw: unknown): ChangelogEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ChangelogEntry[] = [];
  for (const e of raw) {
    if (
      !isRecord(e) ||
      typeof e.id !== 'string' ||
      typeof e.title !== 'string' ||
      typeof e.body !== 'string' ||
      (e.status !== 'draft' && e.status !== 'published') ||
      !strOrNull(e.publishedAt) ||
      !(e.area === null || isArea(e.area)) ||
      typeof e.breaking !== 'boolean' ||
      !strOrNull(e.addedOn) ||
      !strOrNull(e.releaseOn) ||
      !strOrNull(e.migrationNote) ||
      typeof e.authorId !== 'string' ||
      typeof e.createdAt !== 'string'
    )
      return null;
    out.push({
      id: e.id,
      title: e.title,
      body: e.body,
      status: e.status,
      publishedAt: e.publishedAt,
      area: e.area,
      breaking: e.breaking,
      addedOn: e.addedOn,
      releaseOn: e.releaseOn,
      migrationNote: e.migrationNote,
      authorId: e.authorId,
      createdAt: e.createdAt,
    });
  }
  return out;
}

export interface ChangelogDraftInput {
  readonly title: string;
  readonly body: string;
  readonly area: string;
  readonly breaking: boolean;
  readonly releaseOn: string | null;
  readonly migrationNote: string | null;
}

const NOTE_MAX = 4000;

export function checkChangelogDraft(input: ChangelogDraftInput): { ok: true } | { ok: false; why: string } {
  if (input.title.trim() === '' || input.title.trim().length > 200) return { ok: false, why: 'The title is 1 to 200 characters.' };
  if (input.body.trim() === '' || input.body.trim().length > 8000) return { ok: false, why: 'The entry is 1 to 8000 characters.' };
  if (!isArea(input.area)) return { ok: false, why: 'Choose the area the entry belongs to.' };
  if (input.releaseOn !== null && !isDay(input.releaseOn)) return { ok: false, why: 'The release date is a real day, as YYYY-MM-DD.' };
  const note = input.migrationNote?.trim() ?? '';
  if (note.length > NOTE_MAX) return { ok: false, why: `The migration note is at most ${NOTE_MAX} characters.` };
  if (input.breaking && note === '') return { ok: false, why: 'A breaking entry says how to migrate: write the migration note.' };
  return { ok: true };
}
