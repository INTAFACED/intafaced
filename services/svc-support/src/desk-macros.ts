import { createHash, randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import type { SupportMacro, SupportMacroApplied, SupportMacroSaveInput, SupportSignature, SupportTicket } from '@intafaced/contracts';
import { fillSupportMacro, supportMacroUnfilled, supportMacroUnknownPlaceholders } from '@intafaced/contracts/support-macros';
import type { ConsumedSupportApproval } from './action-approval-consume.js';
import type { StaffMember } from './desk-staff.js';

const MACRO_PLACEHOLDER_UNKNOWN = 'support.macro_placeholder_unknown' as const;
const MACRO_PLACEHOLDER_BLANK = 'support.macro_placeholder_blank' as const;
const MACRO_REVISION_STALE = 'support.macro_revision_stale' as const;
const MACRO_NOT_FOUND = 'support.macro_not_found' as const;
const SHORTCODE_TAKEN = 'support.shortcode_taken' as const;
const SHORTCODE_RULE_UNSET = 'support.shortcode_rule_unset' as const;
const SHORTCODE_TOO_SHORT = 'support.shortcode_too_short' as const;
export const MACRO_NOT_LEAD = 'support.not_lead' as const;

export class MacroError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'MacroError';
  }
}

export interface MacroWrite {
  readonly macroId?: string;
  readonly title: string;
  readonly shortcode: string;
  readonly folder: string | null;
  readonly body: string;
  readonly expectedRevision: number;
  readonly actorId: string;
  readonly reason: string;
  readonly at: string;
  readonly approval?: ConsumedSupportApproval;
}

export type MacroPut = { readonly ok: true; readonly macro: SupportMacro } | { readonly ok: false; readonly code: string };

export interface MacroBook {
  list(): Promise<SupportMacro[]>;
  get(macroId: string): Promise<SupportMacro | null>;
  put(input: MacroWrite): Promise<MacroPut>;
  signature(userId: string): Promise<SupportSignature>;
  setSignature(input: SignatureWrite & { at: string }): Promise<SupportSignature | null>;
  publicNames(userIds: readonly string[]): Promise<{ id: string; name: string }[]>;
}

type SignatureWrite = { userId: string; signature: string; publicName?: string | null; expectedRevision: number };

function macroFingerprint(input: Pick<MacroWrite, 'actorId' | 'title' | 'shortcode' | 'folder' | 'body' | 'reason'>): string {
  return createHash('sha256')
    .update(JSON.stringify([input.actorId, input.title, input.shortcode, input.folder, input.body, input.reason]))
    .digest('hex');
}

type Logged = { readonly fingerprint: string; readonly after: SupportMacro; readonly approvedBy?: string; readonly approvalId?: string };

function decide(
  input: MacroWrite,
  current: SupportMacro | null,
  byShortcode: SupportMacro | null,
  logged: (macroId: string, revision: number) => Logged | undefined,
): MacroPut | { readonly write: SupportMacro } {
  const fingerprint = macroFingerprint(input);
  if (input.macroId !== undefined && current === null) return { ok: false, code: MACRO_NOT_FOUND };
  const target = current ?? byShortcode;
  if (target && target.revision === input.expectedRevision + 1) {
    const hit = logged(target.id, target.revision);
    if (hit && hit.fingerprint === fingerprint) return { ok: true, macro: hit.after };
  }
  if (input.macroId === undefined) {
    if (byShortcode) return { ok: false, code: input.expectedRevision === 0 ? SHORTCODE_TAKEN : MACRO_REVISION_STALE };
    if (input.expectedRevision !== 0) return { ok: false, code: MACRO_REVISION_STALE };
  } else {
    if (current!.revision !== input.expectedRevision) return { ok: false, code: MACRO_REVISION_STALE };
    if (byShortcode && byShortcode.id !== current!.id) return { ok: false, code: SHORTCODE_TAKEN };
  }
  return {
    write: {
      id: current?.id ?? randomUUID(),
      title: input.title,
      shortcode: input.shortcode,
      folder: input.folder,
      body: input.body,
      revision: (current?.revision ?? 0) + 1,
      updatedBy: input.actorId,
      updatedAt: input.at,
    },
  };
}

function byFolderThenTitle(a: SupportMacro, b: SupportMacro): number {
  return (a.folder ?? '').localeCompare(b.folder ?? '') || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}

export class MemoryMacroBook implements MacroBook {
  private readonly macros = new Map<string, SupportMacro>();
  readonly log = new Map<string, Logged>();
  private readonly signatures = new Map<string, { signature: string; publicName: string | null; revision: number }>();

  async list(): Promise<SupportMacro[]> {
    return [...this.macros.values()].sort(byFolderThenTitle);
  }

  async get(macroId: string): Promise<SupportMacro | null> {
    return this.macros.get(macroId) ?? null;
  }

  async put(input: MacroWrite): Promise<MacroPut> {
    const current = input.macroId === undefined ? null : (this.macros.get(input.macroId) ?? null);
    const byShortcode = [...this.macros.values()].find((m) => m.shortcode === input.shortcode) ?? null;
    const outcome = decide(input, current, byShortcode, (id, revision) => this.log.get(`${id}:${revision}`));
    if (!('write' in outcome)) return outcome;
    this.macros.set(outcome.write.id, outcome.write);
    this.log.set(`${outcome.write.id}:${outcome.write.revision}`, {
      fingerprint: macroFingerprint(input),
      after: outcome.write,
      ...(input.approval ? { approvedBy: input.approval.approvedBy, approvalId: input.approval.approvalId } : {}),
    });
    return { ok: true, macro: outcome.write };
  }

  async signature(userId: string): Promise<SupportSignature> {
    const row = this.signatures.get(userId);
    return row ? { ...row } : NO_SIGNATURE;
  }

  async publicNames(userIds: readonly string[]): Promise<{ id: string; name: string }[]> {
    return userIds.flatMap((id) => {
      const name = this.signatures.get(id)?.publicName;
      return name ? [{ id, name }] : [];
    });
  }

  async setSignature(input: SignatureWrite): Promise<SupportSignature | null> {
    const now = await this.signature(input.userId);
    const decided = decideSignature(now, input);
    if (decided === 'stale') return null;
    if (decided === 'replay') return now;
    const next = { signature: input.signature, publicName: nameAfter(now, input), revision: now.revision + 1 };
    this.signatures.set(input.userId, next);
    return next;
  }
}

const NO_SIGNATURE: SupportSignature = { signature: null, publicName: null, revision: 0 };
const nameAfter = (now: SupportSignature, input: SignatureWrite): string | null =>
  input.publicName === undefined ? now.publicName : input.publicName;

function decideSignature(now: SupportSignature, input: SignatureWrite): 'write' | 'replay' | 'stale' {
  if (now.revision === input.expectedRevision) return 'write';
  if (now.revision === input.expectedRevision + 1 && now.signature === input.signature && now.publicName === nameAfter(now, input))
    return 'replay';
  return 'stale';
}

type PgSignature = { signature: string; public_name: string | null; revision: number };
const signatureFromPg = (row: PgSignature | undefined): SupportSignature =>
  row ? { signature: row.signature, publicName: row.public_name, revision: row.revision } : NO_SIGNATURE;

type PgMacro = {
  id: string;
  title: string;
  shortcode: string;
  folder: string | null;
  body: string;
  revision: number;
  updated_by: string;
  updated_at: Date | string;
};

const MACRO_COLUMNS = `id, title, shortcode, folder, body, revision, updated_by, updated_at`;

function fromRow(row: PgMacro): SupportMacro {
  return {
    id: row.id,
    title: row.title,
    shortcode: row.shortcode,
    folder: row.folder,
    body: row.body,
    revision: row.revision,
    updatedBy: row.updated_by,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export class SqlMacroBook implements MacroBook {
  constructor(private readonly sql: Sql) {}

  async list(): Promise<SupportMacro[]> {
    const rows = await this.sql<PgMacro[]>`SELECT ${this.sql.unsafe(MACRO_COLUMNS)} FROM support.desk_macros`;
    return rows.map(fromRow).sort(byFolderThenTitle);
  }

  async get(macroId: string): Promise<SupportMacro | null> {
    const rows = await this.sql<PgMacro[]>`SELECT ${this.sql.unsafe(MACRO_COLUMNS)} FROM support.desk_macros WHERE id = ${macroId}`;
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async put(input: MacroWrite): Promise<MacroPut> {
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('support.desk_macros'))`;
      const current =
        input.macroId === undefined
          ? null
          : ((await tx<PgMacro[]>`SELECT ${tx.unsafe(MACRO_COLUMNS)} FROM support.desk_macros WHERE id = ${input.macroId}`).map(
              fromRow,
            )[0] ?? null);
      const byShortcode =
        (await tx<PgMacro[]>`SELECT ${tx.unsafe(MACRO_COLUMNS)} FROM support.desk_macros WHERE shortcode = ${input.shortcode}`).map(
          fromRow,
        )[0] ?? null;
      const target = current ?? byShortcode;
      const logged = target
        ? (
            await tx<{ fingerprint: string; after: SupportMacro }[]>`
              SELECT fingerprint, after FROM support.desk_macro_log WHERE macro_id = ${target.id} AND revision = ${target.revision}
            `
          )[0]
        : undefined;
      const outcome = decide(input, current, byShortcode, (id, revision) =>
        target && id === target.id && revision === target.revision ? logged : undefined,
      );
      if (!('write' in outcome)) return outcome;
      const next = outcome.write;
      if (current === null) {
        await tx`
          INSERT INTO support.desk_macros (id, title, shortcode, folder, body, revision, updated_by, updated_at)
          VALUES (${next.id}, ${next.title}, ${next.shortcode}, ${next.folder}, ${next.body}, ${next.revision}, ${next.updatedBy}, ${next.updatedAt})
        `;
      } else {
        await tx`
          UPDATE support.desk_macros
          SET title = ${next.title}, shortcode = ${next.shortcode}, folder = ${next.folder}, body = ${next.body}, revision = ${next.revision},
              updated_by = ${next.updatedBy}, updated_at = ${next.updatedAt}
          WHERE id = ${next.id}
        `;
      }
      await tx`
        INSERT INTO support.desk_macro_log (macro_id, revision, fingerprint, after, actor_id, reason, approved_by, approval_id, at)
        VALUES (${next.id}, ${next.revision}, ${macroFingerprint(input)}, ${tx.json(next as never)}, ${input.actorId}, ${input.reason},
                ${input.approval?.approvedBy ?? null}, ${input.approval?.approvalId ?? null}, ${input.at})
      `;
      return { ok: true, macro: next } as const;
    }) as Promise<MacroPut>;
  }

  async signature(userId: string): Promise<SupportSignature> {
    const rows = await this.sql<PgSignature[]>`
      SELECT signature, public_name, revision FROM support.staff_signatures WHERE user_id = ${userId}
    `;
    return signatureFromPg(rows[0]);
  }

  async publicNames(userIds: readonly string[]): Promise<{ id: string; name: string }[]> {
    if (userIds.length === 0) return [];
    const rows = await this.sql<{ user_id: string; public_name: string }[]>`
      SELECT user_id, public_name FROM support.staff_signatures WHERE user_id IN ${this.sql(userIds)} AND public_name IS NOT NULL
    `;
    return rows.map((row) => ({ id: row.user_id, name: row.public_name }));
  }

  async setSignature(input: SignatureWrite & { at: string }): Promise<SupportSignature | null> {
    return this.sql.begin(async (tx) => {
      const rows = await tx<PgSignature[]>`
        SELECT signature, public_name, revision FROM support.staff_signatures WHERE user_id = ${input.userId} FOR UPDATE
      `;
      const now = signatureFromPg(rows[0]);
      const decided = decideSignature(now, input);
      if (decided === 'stale') return null;
      if (decided === 'replay') return now;
      const revision = now.revision + 1;
      const publicName = nameAfter(now, input);
      const written = await tx<{ revision: number }[]>`
        INSERT INTO support.staff_signatures (user_id, signature, public_name, revision, updated_at)
        VALUES (${input.userId}, ${input.signature}, ${publicName}, ${revision}, ${input.at})
        ON CONFLICT (user_id) DO UPDATE SET signature = EXCLUDED.signature, public_name = EXCLUDED.public_name,
          revision = EXCLUDED.revision, updated_at = EXCLUDED.updated_at
          WHERE support.staff_signatures.revision = ${now.revision}
        RETURNING revision
      `;
      const mine = { signature: input.signature, publicName, revision };
      if (written.length > 0) return mine;
      const won = signatureFromPg(
        (
          await tx<PgSignature[]>`
        SELECT signature, public_name, revision FROM support.staff_signatures WHERE user_id = ${input.userId}
      `
        )[0],
      );
      return won.signature === mine.signature && won.publicName === publicName && won.revision === revision ? won : null;
    }) as Promise<SupportSignature | null>;
  }
}

export class DeskMacros {
  constructor(
    private readonly book: MacroBook,
    private readonly support: {
      listStaff(): Promise<StaffMember[]>;
      getTicket(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportTicket>;
    },
    private readonly shortcodeMin: number | null,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  async list(): Promise<SupportMacro[]> {
    return this.book.list();
  }

  async save(actorId: string, input: SupportMacroSaveInput, approval?: ConsumedSupportApproval): Promise<SupportMacro> {
    const actor = (await this.support.listStaff()).find((member) => member.userId === actorId);
    if (actor?.role !== 'lead') throw new MacroError(MACRO_NOT_LEAD);
    if (this.shortcodeMin === null) throw new MacroError(SHORTCODE_RULE_UNSET);
    if ([...input.shortcode].length < this.shortcodeMin) throw new MacroError(SHORTCODE_TOO_SHORT);
    if (supportMacroUnknownPlaceholders(input.body).length > 0) throw new MacroError(MACRO_PLACEHOLDER_UNKNOWN);
    const put = await this.book.put({
      ...(input.macroId === undefined ? {} : { macroId: input.macroId }),
      title: input.title,
      shortcode: input.shortcode,
      folder: input.folder,
      body: input.body,
      expectedRevision: input.expectedRevision,
      actorId,
      reason: input.reason,
      at: this.now(),
      ...(approval ? { approval } : {}),
    });
    if (!put.ok) throw new MacroError(put.code);
    return put.macro;
  }

  async apply(actorId: string, input: { ticketId: string; macroId: string }): Promise<SupportMacroApplied> {
    const ticket = await this.support.getTicket({ userId: actorId, ticketId: input.ticketId, asOperator: true });
    const macro = await this.book.get(input.macroId);
    if (!macro) throw new MacroError(MACRO_NOT_FOUND);
    const text = fillSupportMacro(macro.body, { 'requester.name': null, 'ticket.id': ticket.id, 'agent.name': null });
    return { macroId: macro.id, revision: macro.revision, text, unfilled: supportMacroUnfilled(text) };
  }

  async signature(userId: string): Promise<SupportSignature> {
    return this.book.signature(userId);
  }

  async publicNames(userIds: readonly string[]): Promise<{ id: string; name: string }[]> {
    return this.book.publicNames([...new Set(userIds)]);
  }

  async setSignature(userId: string, input: Omit<SignatureWrite, 'userId'>): Promise<SupportSignature> {
    if (supportMacroUnfilled(input.signature).length > 0) throw new MacroError(MACRO_PLACEHOLDER_BLANK);
    const saved = await this.book.setSignature({ userId, ...input, at: this.now() });
    if (saved === null) throw new MacroError(MACRO_REVISION_STALE);
    return saved;
  }
}
