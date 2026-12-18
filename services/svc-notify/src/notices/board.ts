import { createHash, randomUUID } from 'node:crypto';
import type { ActionApproval, ActionApprovalConsumeInput, MarketMaintenanceRead, NoticeCategory } from '@intafaced/contracts';
import { MARKET_COMPONENT_PATTERN } from '@intafaced/contracts/market-maintenance';
import type { CommandLog } from '../preferences/account.js';
import {
  ChangelogError,
  CHANGELOG_LIST_MAX,
  normaliseChangelog,
  retiredEndpoints,
  upcomingEntries,
  type Changelog,
  type ChangelogCode,
  type ChangelogInput,
  type RetiredEndpoint,
} from './changelog.js';
import {
  AudienceUnavailableError,
  NOTICE_AUDIENCES,
  isNoticeAudience,
  type AudienceMembership,
  type MemberAudience,
  type NoticeAudience,
} from './audiences.js';
import { inLanguage, translationsField, translationsForHash, type NoticeTranslations } from './translations.js';
import { buildStatusFeed, clampStatusDays, openIncidentRoots, STATUS_FEED_ROWS_MAX, type StatusFeed } from './status-feed.js';
import {
  NOTICE_KINDS,
  INCIDENT_PHASES,
  STATUS_COMPONENT_PATTERN,
  NOTICE_ASSET_PATTERN,
  NOTICE_NETWORK_PATTERN,
  MAINTENANCE_REMINDER_MINUTES_MAX,
  MAINTENANCE_REMINDERS_MAX,
} from '@intafaced/contracts/notify-call-schemas';

export type NoticeKind = (typeof NOTICE_KINDS)[number];
export type NoticeStatus = 'draft' | 'published';

export const STATUS_COMPONENTS = ['api', 'webhooks', 'console'] as const;
export type StatusComponent = string;

export const INCIDENT_IMPACTS = ['none', 'minor', 'major', 'critical'] as const;
export type IncidentImpact = (typeof INCIDENT_IMPACTS)[number];

export type IncidentPhase = (typeof INCIDENT_PHASES)[number];

export type NoticeCode =
  | 'notify.notices_unavailable'
  | 'notify.notices_limit_invalid'
  | 'notify.notices_cursor_unknown'
  | 'notify.notice_not_found'
  | 'notify.notice_kind_unknown'
  | 'notify.notice_copy_unset'
  | 'notify.notice_publish_approval_unavailable'
  | 'notify.notice_publish_same_operator'
  | 'notify.notice_approval_spent'
  | 'notify.notice_published_immutable'
  | 'notify.notice_incident_fields_invalid'
  | 'notify.notice_component_unknown'
  | 'notify.notice_impact_unset'
  | 'notify.notice_parent_invalid'
  | 'notify.notice_scope_invalid'
  | 'notify.notice_phase_unset'
  | 'notify.notice_phase_invalid'
  | 'notify.notice_incident_resolved'
  | 'notify.notice_reminders_invalid'
  | 'notify.notice_audience_invalid'
  | 'notify.notice_translation_invalid'
  | 'notify.notice_audience_unavailable'
  | 'notify.notice_effective_invalid'
  | 'notify.notice_effective_passed'
  | 'status.category_unknown'
  | ChangelogCode;

export class NoticeError extends Error {
  constructor(readonly code: NoticeCode) {
    super(code);
    this.name = 'NoticeError';
  }
}

export type NoticeWire = {
  readonly id: string;
  readonly kind: NoticeKind;
  readonly title: string;
  readonly body: string;
  readonly status: NoticeStatus;
  readonly publishedAt: string | null;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  readonly version: number;
  readonly asset: string | null;
  readonly network: string | null;
  readonly phase: IncidentPhase | null;
  readonly changelog: Changelog | null;
  readonly category: NoticeCategory | null;
  readonly audience: NoticeAudience;
};

export type NoticeRow = {
  id: string;
  kind: NoticeKind;
  title: string;
  body: string;
  status: NoticeStatus;
  publishedAt: Date | null;
  startsAt: Date | null;
  endsAt: Date | null;
  version: number;
  impact: IncidentImpact | null;
  components: readonly StatusComponent[];
  parentId: string | null;
  resolves: boolean;
  asset: string | null;
  network: string | null;
  phase: IncidentPhase | null;
  changelog: Changelog | null;
  category?: NoticeCategory | null;
  reminderOffsets?: readonly number[];
  audience?: NoticeAudience;
  translations?: NoticeTranslations;
  authorId: string;
  clientRequestId: string;
  publishClientRequestId: string | null;
  approvalId: string | null;
  createdAt: Date;
};

export type OperatorNotice = NoticeWire & {
  readonly reminderOffsets: readonly number[];
  readonly impact: IncidentImpact | null;
  readonly components: readonly StatusComponent[];
  readonly parentId: string | null;
  readonly resolves: boolean;
  readonly authorId: string;
  readonly createdAt: string;
};

export type NoticePublishProposal = {
  readonly actionType: typeof NOTICE_PUBLISH_ACTION;
  readonly targetService: 'svc-notify';
  readonly targetId: string;
  readonly expectedVersion: string;
  readonly payloadHash: string;
};

const OPEN_THREADS_MAX = 500;

const NOTICE_PUBLISH_ACTION = 'notify.notice.publish';

export type NoticeStatusRead = {
  readonly incidents: readonly NoticeWire[];
  readonly maintenance: readonly NoticeWire[];
};

export type FundingIncident = { readonly root: NoticeWire; readonly latest: NoticeWire };

export type FundingNotices = {
  readonly asset: string;
  readonly network: string;
  readonly incidents: readonly FundingIncident[];
  readonly maintenance: readonly NoticeWire[];
};

export function fourEyesRefused(approval: ActionApproval, publisherId: string): boolean {
  return (
    approval.approverId == null ||
    approval.approverId === publisherId ||
    approval.approverId === approval.requesterId ||
    approval.kind === 'same_person' ||
    (approval.status !== 'CONSUMED' && approval.status !== 'APPROVED')
  );
}

export interface NoticeApprovalConsumer {
  consume(input: ActionApprovalConsumeInput): Promise<ActionApproval>;
}

export interface NoticeStore {
  insert(row: NoticeRow): Promise<void>;
  findByDraftRequest(authorId: string, clientRequestId: string): Promise<NoticeRow | null>;
  findById(id: string): Promise<NoticeRow | null>;
  listPublished(kind: NoticeKind | null, limit: number, after?: NoticeCursor): Promise<readonly NoticeRow[]>;
  listOpenForAudiences(audiences: readonly MemberAudience[], at: Date, limit: number): Promise<readonly NoticeRow[]>;
  listPublishedForStatus(limit: number): Promise<readonly NoticeRow[]>;
  listUpcomingMaintenance(at: Date, limit: number): Promise<readonly NoticeRow[]>;
  listAll(kind: NoticeKind | null, limit: number): Promise<readonly NoticeRow[]>;
  resolved(rootId: string): Promise<boolean>;
  openIncidentThreads(limit: number): Promise<readonly NoticeRow[]>;
  markPublished(id: string, patch: { publishedAt: Date; approvalId: string; publishClientRequestId: string }): Promise<void>;
  approvalOutcome(approvalId: string): Promise<'published' | 'refused_same_operator' | null>;
  recordApproval(
    approvalId: string,
    noticeId: string,
    publisherId: string,
    outcome: 'published' | 'refused_same_operator',
  ): Promise<'inserted' | 'exists'>;
}

export const NOTICES_LIST_LIMIT_MAX = 50;

export type NoticeCursor = { readonly publishedAt: Date; readonly id: string };

function clampNoticeLimit(limit: number): number {
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1) {
    throw new NoticeError('notify.notices_limit_invalid');
  }
  return Math.min(limit, NOTICES_LIST_LIMIT_MAX);
}

function isKind(value: string): value is NoticeKind {
  return (NOTICE_KINDS as readonly string[]).includes(value);
}

function toNoticeWire(row: NoticeRow): NoticeWire {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    status: row.status,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    startsAt: row.startsAt?.toISOString() ?? null,
    endsAt: row.endsAt?.toISOString() ?? null,
    version: row.version,
    asset: row.asset,
    network: row.network,
    phase: row.phase,
    changelog: row.changelog,
    category: row.category ?? null,
    audience: row.audience ?? 'everyone',
  };
}

export type LocalizedNotice = NoticeWire & { readonly language: string };

function toLocalizedNotice(row: NoticeRow, language: string | null | undefined): LocalizedNotice {
  const text = inLanguage({ title: row.title, body: row.body }, row.translations, language);
  return { ...toNoticeWire(row), title: text.title, body: text.body, language: text.language };
}

const forEveryone = (row: NoticeRow): boolean => (row.audience ?? 'everyone') === 'everyone';

export function toOperatorNotice(row: NoticeRow): OperatorNotice {
  return {
    ...toNoticeWire(row),
    reminderOffsets: row.reminderOffsets ?? [],
    impact: row.impact,
    components: row.components,
    parentId: row.parentId,
    resolves: row.resolves,
    authorId: row.authorId,
    createdAt: row.createdAt.toISOString(),
  };
}

function noticeIsOpen(row: NoticeRow, now: Date): boolean {
  if (row.status !== 'published') return false;
  if (row.startsAt && row.startsAt.getTime() > now.getTime()) return false;
  if (row.endsAt && row.endsAt.getTime() <= now.getTime()) return false;
  return true;
}

function payloadHash(row: NoticeRow): string {
  const status =
    row.impact || row.components.length > 0 || row.parentId || row.resolves
      ? { impact: row.impact, components: row.components, parentId: row.parentId, resolves: row.resolves }
      : undefined;
  const scope = row.asset !== null || row.phase !== null ? { asset: row.asset, network: row.network, phase: row.phase } : undefined;
  const payload = JSON.stringify({
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    version: row.version,
    ...(status ? { status } : {}),
    ...(scope ? { scope } : {}),
    ...(row.changelog ? { changelog: row.changelog } : {}),
    ...(row.reminderOffsets?.length ? { reminders: row.reminderOffsets } : {}),
    ...(row.category ? { category: row.category } : {}),
    ...(row.audience && row.audience !== 'everyone' ? { audience: row.audience } : {}),
    ...(translationsForHash(row.translations).length ? { translations: translationsForHash(row.translations) } : {}),
    ...(row.kind === 'fee_change' ? { effectiveAt: row.startsAt?.toISOString() ?? null } : {}),
  });
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

function reminderFields(kind: NoticeKind, input: readonly number[] | null | undefined, startsAt: Date | null): number[] {
  const offsets = [...new Set(input ?? [])].sort((a, b) => b - a);
  if (offsets.length === 0) return [];
  if (
    kind !== 'maintenance' ||
    startsAt === null ||
    offsets.length > MAINTENANCE_REMINDERS_MAX ||
    offsets.some((o) => !Number.isInteger(o) || o < 1 || o > MAINTENANCE_REMINDER_MINUTES_MAX)
  )
    throw new NoticeError('notify.notice_reminders_invalid');
  return offsets;
}

const CHANGELOG_ROWS_MAX = 500;

function audienceField(kind: NoticeKind, input: string | null | undefined): NoticeAudience {
  if (input == null || input === '' || input === 'everyone') return 'everyone';
  if (!isNoticeAudience(input) || kind !== 'announcement') throw new NoticeError('notify.notice_audience_invalid');
  return input;
}

function changelogFields(kind: NoticeKind, input: ChangelogInput | null | undefined): Changelog | null {
  if (kind !== 'changelog') {
    if (input != null) throw new NoticeError('notify.changelog_fields_invalid');
    return null;
  }
  if (input == null) return null;
  try {
    return normaliseChangelog(input);
  } catch (err) {
    if (err instanceof ChangelogError) throw new NoticeError(err.code);
    throw err;
  }
}

function parseOptionalInstant(value: string | null | undefined, code: NoticeCode): Date | null {
  if (value == null) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new NoticeError(code);
  return date;
}

type PublishReplay = { ok: true; notice: NoticeWire } | { ok: false; code: NoticeCode };

export class MemoryNoticeStore implements NoticeStore {
  private readonly rows = new Map<string, NoticeRow>();
  private readonly approvals = new Map<string, 'published' | 'refused_same_operator'>();

  async insert(row: NoticeRow): Promise<void> {
    this.rows.set(row.id, row);
  }

  async findByDraftRequest(authorId: string, clientRequestId: string): Promise<NoticeRow | null> {
    for (const row of this.rows.values()) {
      if (row.authorId === authorId && row.clientRequestId === clientRequestId) return row;
    }
    return null;
  }

  async findById(id: string): Promise<NoticeRow | null> {
    return this.rows.get(id) ?? null;
  }

  async listPublished(kind: NoticeKind | null, limit: number, after?: NoticeCursor): Promise<readonly NoticeRow[]> {
    const order = (a: { publishedAt: Date | null; id: string }, b: { publishedAt: Date | null; id: string }) =>
      (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0) || a.id.localeCompare(b.id);
    return [...this.rows.values()]
      .filter((row) => row.status === 'published' && forEveryone(row) && (kind == null || row.kind === kind))
      .filter((row) => !after || order(row, after) > 0)
      .sort(order)
      .slice(0, limit);
  }

  async listOpenForAudiences(audiences: readonly MemberAudience[], at: Date, limit: number): Promise<readonly NoticeRow[]> {
    return [...this.rows.values()]
      .filter((row) => noticeIsOpen(row, at) && (audiences as readonly string[]).includes(row.audience ?? 'everyone'))
      .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0) || a.id.localeCompare(b.id))
      .slice(0, limit);
  }

  async listPublishedForStatus(limit: number): Promise<readonly NoticeRow[]> {
    return [...this.rows.values()]
      .filter((row) => row.status === 'published' && forEveryone(row) && (row.kind === 'incident' || row.kind === 'maintenance'))
      .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0) || a.id.localeCompare(b.id))
      .slice(0, limit);
  }

  async listUpcomingMaintenance(at: Date, limit: number): Promise<readonly NoticeRow[]> {
    return [...this.rows.values()]
      .filter(
        (row) =>
          row.status === 'published' &&
          row.kind === 'maintenance' &&
          row.startsAt !== null &&
          row.startsAt.getTime() > at.getTime() &&
          (row.reminderOffsets?.length ?? 0) > 0,
      )
      .sort((a, b) => a.startsAt!.getTime() - b.startsAt!.getTime() || a.id.localeCompare(b.id))
      .slice(0, limit);
  }

  async listAll(kind: NoticeKind | null, limit: number): Promise<readonly NoticeRow[]> {
    return [...this.rows.values()]
      .filter((row) => kind == null || row.kind === kind)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, limit);
  }

  async resolved(rootId: string): Promise<boolean> {
    return [...this.rows.values()].some((row) => row.parentId === rootId && row.status === 'published' && row.resolves);
  }

  async openIncidentThreads(limit: number): Promise<readonly NoticeRow[]> {
    const rows = [...this.rows.values()];
    const open = new Set<string>();
    for (const row of rows)
      if (row.kind === 'incident' && row.parentId === null && row.status === 'published' && !(await this.resolved(row.id)))
        open.add(row.id);
    return rows
      .filter((row) => open.has(row.id) || (row.parentId !== null && open.has(row.parentId)))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, limit);
  }

  async markPublished(id: string, patch: { publishedAt: Date; approvalId: string; publishClientRequestId: string }): Promise<void> {
    const row = this.rows.get(id);
    if (!row || row.status !== 'draft') throw new NoticeError('notify.notice_published_immutable');
    if (row.parentId !== null && (await this.resolved(row.parentId))) throw new NoticeError('notify.notice_incident_resolved');
    row.status = 'published';
    row.publishedAt = patch.publishedAt;
    row.approvalId = patch.approvalId;
    row.publishClientRequestId = patch.publishClientRequestId;
  }

  async approvalOutcome(approvalId: string): Promise<'published' | 'refused_same_operator' | null> {
    return this.approvals.get(approvalId) ?? null;
  }

  async recordApproval(
    approvalId: string,
    _noticeId: string,
    _publisherId: string,
    outcome: 'published' | 'refused_same_operator',
  ): Promise<'inserted' | 'exists'> {
    if (this.approvals.has(approvalId)) return 'exists';
    this.approvals.set(approvalId, outcome);
    return 'inserted';
  }
}

export class NoticeBoard {
  constructor(
    private readonly store: NoticeStore,
    private readonly approvals: NoticeApprovalConsumer | null,
    private readonly commands: CommandLog,
    private readonly now: () => Date = () => new Date(),
    private readonly pageComponents: () => Promise<readonly string[]> = async () => [],
    private readonly onPublished: (row: NoticeRow) => Promise<void> = async () => undefined,
    private readonly closedMaintenance: (ids: readonly string[]) => Promise<ReadonlySet<string>> = async () => new Set(),
    private readonly noticeCategories: () => Promise<readonly NoticeCategory[] | null> = async () => null,
    private readonly membership: AudienceMembership | null = null,
  ) {}

  private async publishedForStatus(): Promise<readonly NoticeRow[]> {
    const rows = await this.store.listPublishedForStatus(STATUS_FEED_ROWS_MAX);
    const windows = rows.filter((row) => row.kind === 'maintenance').map((row) => row.id);
    if (windows.length === 0) return rows;
    const closed = await this.closedMaintenance(windows);
    return closed.size === 0 ? rows : rows.filter((row) => !closed.has(row.id));
  }

  async maintenanceNotice(id: string): Promise<NoticeRow | null> {
    const row = await this.store.findById(id);
    return row && row.kind === 'maintenance' ? row : null;
  }

  async maintenanceRows(limit: number): Promise<readonly NoticeRow[]> {
    return this.store.listAll('maintenance', clampNoticeLimit(limit));
  }

  async upcomingMaintenance(at: Date, limit: number): Promise<readonly NoticeRow[]> {
    return this.store.listUpcomingMaintenance(at, limit);
  }

  async draft(
    authorId: string,
    input: {
      kind: string;
      title: string;
      body: string;
      startsAt?: string | null;
      endsAt?: string | null;
      impact?: string | null;
      components?: readonly string[] | null;
      parentId?: string | null;
      resolves?: boolean | null;
      asset?: string | null;
      network?: string | null;
      phase?: string | null;
      changelog?: ChangelogInput | null;
      reminderOffsets?: readonly number[] | null;
      category?: string | null;
      audience?: string | null;
      translations?: Readonly<Record<string, { title: string; body: string }>> | null;
      clientRequestId: string;
    },
  ): Promise<NoticeWire> {
    const existing = await this.store.findByDraftRequest(authorId, input.clientRequestId);
    if (existing) return toNoticeWire(existing);
    if (!isKind(input.kind)) throw new NoticeError('notify.notice_kind_unknown');
    const title = input.title.trim();
    const body = input.body.trim();
    if (!title || !body) throw new NoticeError('notify.notice_copy_unset');
    const status = await this.statusFields({ ...input, kind: input.kind });
    const changelog = changelogFields(input.kind, input.changelog);
    const startsAt = parseOptionalInstant(input.startsAt, 'notify.notice_copy_unset');
    const endsAt = parseOptionalInstant(input.endsAt, 'notify.notice_copy_unset');
    if (input.kind === 'fee_change' && (startsAt === null || endsAt !== null)) throw new NoticeError('notify.notice_effective_invalid');
    if (input.kind === 'fee_change' && startsAt !== null && startsAt.getTime() <= this.now().getTime())
      throw new NoticeError('notify.notice_effective_passed');
    const reminderOffsets = reminderFields(input.kind, input.reminderOffsets, startsAt);
    const category = await this.categoryField(input.kind, input.category);
    const audience = audienceField(input.kind, input.audience);
    const translations = translationsField(input.translations);
    if (audience !== 'everyone' && !this.membership) throw new NoticeError('notify.notice_audience_unavailable');
    const row: NoticeRow = {
      id: randomUUID(),
      kind: input.kind,
      title,
      body,
      status: 'draft',
      publishedAt: null,
      startsAt,
      endsAt,
      version: 1,
      ...status,
      changelog,
      reminderOffsets,
      category,
      audience,
      translations,
      authorId,
      clientRequestId: input.clientRequestId,
      publishClientRequestId: null,
      approvalId: null,
      createdAt: this.now(),
    };
    await this.store.insert(row);
    return toNoticeWire(row);
  }

  private async categoryField(kind: NoticeKind, id: string | null | undefined): Promise<NoticeCategory | null> {
    if (id === null || id === undefined || id === '') return null;
    if (kind !== 'announcement') throw new NoticeError('status.category_unknown');
    const listed = (await this.noticeCategories())?.find((c) => c.id === id);
    if (!listed) throw new NoticeError('status.category_unknown');
    return { id: listed.id, name: listed.name };
  }

  private async statusFields(input: {
    kind: NoticeKind;
    impact?: string | null;
    components?: readonly string[] | null;
    parentId?: string | null;
    resolves?: boolean | null;
    asset?: string | null;
    network?: string | null;
    phase?: string | null;
  }): Promise<Pick<NoticeRow, 'impact' | 'components' | 'parentId' | 'resolves' | 'asset' | 'network' | 'phase'>> {
    const components = [...new Set(input.components ?? [])];
    const impact = input.impact ?? null;
    const parentId = input.parentId ?? null;
    const resolves = input.resolves === true;
    const incident = input.kind === 'incident';
    if (!incident && (impact !== null || parentId !== null || resolves)) throw new NoticeError('notify.notice_incident_fields_invalid');
    if (!incident && input.kind !== 'maintenance' && components.length > 0) throw new NoticeError('notify.notice_incident_fields_invalid');
    const named = (c: string) =>
      (STATUS_COMPONENTS as readonly string[]).includes(c) || (input.kind === 'maintenance' && MARKET_COMPONENT_PATTERN.test(c));
    if (components.some((c) => !named(c))) {
      const defined = new Set(await this.pageComponents());
      if (components.some((c) => !named(c) && !defined.has(c))) throw new NoticeError('notify.notice_component_unknown');
    }
    if (impact !== null && !(INCIDENT_IMPACTS as readonly string[]).includes(impact))
      throw new NoticeError('notify.notice_incident_fields_invalid');
    if (incident && components.length > 0 && impact === null) throw new NoticeError('notify.notice_impact_unset');
    let parent: NoticeRow | null = null;
    if (parentId !== null) {
      parent = await this.store.findById(parentId);
      if (!parent || parent.kind !== 'incident' || parent.parentId !== null) throw new NoticeError('notify.notice_parent_invalid');
      if (await this.resolvedIncident(parentId)) throw new NoticeError('notify.notice_incident_resolved');
    }
    const scope = this.scopeFields(input, incident, resolves, parent);
    return { impact: impact as IncidentImpact | null, components: components as StatusComponent[], parentId, resolves, ...scope };
  }

  private scopeFields(
    input: { kind: NoticeKind; asset?: string | null; network?: string | null; phase?: string | null },
    incident: boolean,
    resolves: boolean,
    parent: NoticeRow | null,
  ): Pick<NoticeRow, 'asset' | 'network' | 'phase'> {
    let asset = input.asset ?? null;
    let network = input.network ?? null;
    const phase = input.phase ?? null;
    if ((asset === null) !== (network === null)) throw new NoticeError('notify.notice_scope_invalid');
    if (asset !== null && !incident && input.kind !== 'maintenance') throw new NoticeError('notify.notice_scope_invalid');
    if (asset !== null && (!NOTICE_ASSET_PATTERN.test(asset) || !NOTICE_NETWORK_PATTERN.test(network!)))
      throw new NoticeError('notify.notice_scope_invalid');
    if (phase !== null && !incident) throw new NoticeError('notify.notice_incident_fields_invalid');
    if (phase !== null && !(INCIDENT_PHASES as readonly string[]).includes(phase)) throw new NoticeError('notify.notice_phase_invalid');
    if (parent !== null) {
      if (asset !== null && (asset !== parent.asset || network !== parent.network)) throw new NoticeError('notify.notice_scope_invalid');
      asset = parent.asset;
      network = parent.network;
    }
    if (incident && asset !== null) {
      if (phase === null) throw new NoticeError('notify.notice_phase_unset');
      if ((phase === 'resolved') !== resolves) throw new NoticeError('notify.notice_phase_invalid');
    } else if (phase !== null) {
      throw new NoticeError('notify.notice_scope_invalid');
    }
    return { asset, network, phase: phase as IncidentPhase | null };
  }

  private resolvedIncident(rootId: string): Promise<boolean> {
    return this.store.resolved(rootId);
  }

  async operatorNotices(input: { kind?: string | null; limit: number }): Promise<readonly OperatorNotice[]> {
    const limit = clampNoticeLimit(input.limit);
    const kind = input.kind == null || input.kind === '' ? null : input.kind;
    if (kind != null && !isKind(kind)) throw new NoticeError('notify.notice_kind_unknown');
    const rows = new Map((await this.store.listAll(kind, limit)).map((row) => [row.id, row]));
    if (kind === null || kind === 'incident')
      for (const row of await this.store.openIncidentThreads(OPEN_THREADS_MAX)) if (!rows.has(row.id)) rows.set(row.id, row);
    return [...rows.values()].map(toOperatorNotice);
  }

  async publishProposal(id: string): Promise<NoticePublishProposal> {
    const row = await this.store.findById(id);
    if (!row) throw new NoticeError('notify.notice_not_found');
    if (row.status === 'published') throw new NoticeError('notify.notice_published_immutable');
    if (row.parentId !== null && (await this.resolvedIncident(row.parentId))) throw new NoticeError('notify.notice_incident_resolved');
    return {
      actionType: NOTICE_PUBLISH_ACTION,
      targetService: 'svc-notify',
      targetId: row.id,
      expectedVersion: String(row.version),
      payloadHash: payloadHash(row),
    };
  }

  async notices(input: { kind?: string | null; limit: number; after?: string | null }): Promise<readonly NoticeWire[]> {
    return (await this.noticesPage(input)).notices;
  }

  async noticesPage(input: {
    kind?: string | null;
    limit: number;
    after?: string | null;
  }): Promise<{ notices: readonly NoticeWire[]; next: string | null }> {
    const limit = clampNoticeLimit(input.limit);
    const kind = input.kind == null || input.kind === '' ? null : input.kind;
    if (kind != null && !isKind(kind)) throw new NoticeError('notify.notice_kind_unknown');
    let cursor: NoticeCursor | undefined;
    if (input.after != null) {
      const row = await this.store.findById(input.after.toLowerCase());
      if (!row || row.status !== 'published' || !forEveryone(row) || row.publishedAt === null || (kind !== null && row.kind !== kind)) {
        throw new NoticeError('notify.notices_cursor_unknown');
      }
      cursor = { publishedAt: row.publishedAt, id: row.id };
    }
    const rows = await this.store.listPublished(kind, limit + 1, cursor);
    const page = rows.slice(0, limit).map(toNoticeWire);
    return { notices: page, next: rows.length > limit ? (page.at(-1)?.id ?? null) : null };
  }

  async publishedForFanOut(id: string): Promise<NoticeRow | null> {
    const row = await this.store.findById(id);
    return row && row.status === 'published' && forEveryone(row) ? row : null;
  }

  async incidentState(id: string): Promise<'unknown' | 'open' | 'resolved'> {
    const row = await this.store.findById(id);
    if (!row || row.kind !== 'incident' || row.parentId !== null || row.status !== 'published') return 'unknown';
    return (await this.resolvedIncident(id)) ? 'resolved' : 'open';
  }

  async notice(id: string): Promise<NoticeWire> {
    const row = await this.store.findById(id);
    if (!row || row.status !== 'published' || !forEveryone(row)) throw new NoticeError('notify.notice_not_found');
    return toNoticeWire(row);
  }

  audiences(): readonly { id: NoticeAudience; available: boolean }[] {
    return NOTICE_AUDIENCES.map((id) => ({ id, available: id === 'everyone' || this.membership !== null }));
  }

  async memberNotices(userId: string, input: { limit: number }, at: Date = this.now()): Promise<readonly NoticeWire[]> {
    const limit = clampNoticeLimit(input.limit);
    if (!this.membership) throw new NoticeError('notify.notice_audience_unavailable');
    let audiences: ReadonlySet<MemberAudience>;
    try {
      audiences = await this.membership.audiencesOf(userId);
    } catch (err) {
      if (err instanceof AudienceUnavailableError) throw new NoticeError('notify.notice_audience_unavailable');
      throw err;
    }
    if (audiences.size === 0) return [];
    return (await this.store.listOpenForAudiences([...audiences], at, limit)).map(toNoticeWire);
  }

  async changelog(input: {
    area?: string | null;
    breaking?: boolean | null;
    limit: number;
    language?: string | null;
  }): Promise<readonly LocalizedNotice[]> {
    const limit = Math.min(clampNoticeLimit(input.limit), CHANGELOG_LIST_MAX);
    const area = input.area == null || input.area === '' ? null : input.area;
    const rows = await this.store.listPublished('changelog', CHANGELOG_ROWS_MAX);
    return rows
      .filter((row) => (area === null || row.changelog?.area === area) && (input.breaking !== true || row.changelog?.breaking === true))
      .slice(0, limit)
      .map((row) => toLocalizedNotice(row, input.language));
  }

  async upcomingChanges(
    at: Date = this.now(),
    language?: string | null,
  ): Promise<{ upcoming: readonly LocalizedNotice[]; retired: readonly RetiredEndpoint[] }> {
    const rows = await this.store.listPublished('changelog', CHANGELOG_ROWS_MAX);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const entries = rows.map(toNoticeWire);
    return {
      upcoming: upcomingEntries(entries, at).map((entry) => toLocalizedNotice(byId.get(entry.id)!, language)),
      retired: retiredEndpoints(rows.map((row) => toLocalizedNotice(row, language))),
    };
  }

  async noticeStatus(at: Date = this.now()): Promise<NoticeStatusRead> {
    const published = await this.publishedForStatus();
    return {
      incidents: openIncidentRoots(published, at).map(toNoticeWire),
      maintenance: published.filter((row) => row.kind === 'maintenance' && noticeIsOpen(row, at)).map(toNoticeWire),
    };
  }

  async marketMaintenance(at: Date = this.now()): Promise<MarketMaintenanceRead> {
    const published = await this.publishedForStatus();
    const windows = published
      .filter((row) => row.kind === 'maintenance' && row.status === 'published')
      .filter((row) => row.endsAt === null || row.endsAt.getTime() > at.getTime())
      .map((row) => ({ row, markets: row.components.filter((c) => MARKET_COMPONENT_PATTERN.test(c)) }))
      .filter(({ markets }) => markets.length > 0)
      .sort(
        (a, b) =>
          (a.row.startsAt?.getTime() ?? Number.NEGATIVE_INFINITY) - (b.row.startsAt?.getTime() ?? Number.NEGATIVE_INFINITY) ||
          a.row.id.localeCompare(b.row.id),
      )
      .map(({ row, markets }) => ({
        id: row.id,
        title: row.title,
        markets,
        startsAt: row.startsAt?.toISOString() ?? null,
        endsAt: row.endsAt?.toISOString() ?? null,
      }));
    return { windows };
  }

  async fundingNotices(input: { asset: string; network: string }, at: Date = this.now()): Promise<FundingNotices> {
    if (!NOTICE_ASSET_PATTERN.test(input.asset) || !NOTICE_NETWORK_PATTERN.test(input.network))
      throw new NoticeError('notify.notice_scope_invalid');
    const published = await this.publishedForStatus();
    const onScope = (row: NoticeRow) => row.asset === input.asset && row.network === input.network;
    const incidents = openIncidentRoots(published, at)
      .filter(onScope)
      .map((root) => {
        const entries = published.filter((row) => row.id === root.id || row.parentId === root.id);
        const later = (x: NoticeRow, y: NoticeRow) =>
          x.publishedAt!.getTime() - y.publishedAt!.getTime() ||
          x.createdAt.getTime() - y.createdAt.getTime() ||
          (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
        const latest = entries.reduce((a, b) => (later(b, a) > 0 ? b : a));
        return { root: toNoticeWire(root), latest: toNoticeWire(latest) };
      });
    const maintenance = published.filter((row) => row.kind === 'maintenance' && onScope(row) && noticeIsOpen(row, at)).map(toNoticeWire);
    return { asset: input.asset, network: input.network, incidents, maintenance };
  }

  async statusFeed(input: { days: number }, at: Date = this.now()): Promise<StatusFeed> {
    return this.statusFeedFor(STATUS_COMPONENTS, input, at);
  }

  async statusFeedFor(components: readonly string[], input: { days: number }, at: Date = this.now()): Promise<StatusFeed> {
    const days = clampStatusDays(input.days);
    const rows = await this.publishedForStatus();
    return buildStatusFeed(rows, at, days, components);
  }

  async currentAnnouncement(at: Date = this.now()): Promise<NoticeWire | null> {
    const rows = await this.store.listPublished('announcement', NOTICES_LIST_LIMIT_MAX);
    const open = rows.filter((row) => noticeIsOpen(row, at));
    const current = open[0];
    return current ? toNoticeWire(current) : null;
  }

  async publish(
    publisherId: string,
    input: { id: string; clientRequestId: string; approvalId: string; operationId: string },
  ): Promise<NoticeWire> {
    const replay = await this.commands.find(publisherId, 'publishNotice', input.clientRequestId);
    if (replay) {
      const stored = replay as PublishReplay;
      if (!stored.ok) throw new NoticeError(stored.code);
      return stored.notice;
    }
    const fail = async (code: NoticeCode): Promise<never> => {
      await this.commands.put(publisherId, 'publishNotice', input.clientRequestId, { ok: false, code } satisfies PublishReplay);
      throw new NoticeError(code);
    };
    const row = await this.store.findById(input.id);
    if (!row) return fail('notify.notice_not_found');
    if (row.status === 'published') return fail('notify.notice_published_immutable');
    if (row.kind === 'fee_change' && (!row.startsAt || row.startsAt.getTime() <= this.now().getTime()))
      return fail('notify.notice_effective_passed');
    if (row.parentId) {
      const parent = await this.store.findById(row.parentId);
      if (!parent || parent.status !== 'published') return fail('notify.notice_parent_invalid');
      if (await this.resolvedIncident(row.parentId)) return fail('notify.notice_incident_resolved');
    }
    if (!this.approvals) return fail('notify.notice_publish_approval_unavailable');
    const spent = await this.store.approvalOutcome(input.approvalId);
    if (spent) return fail('notify.notice_approval_spent');
    let approval: ActionApproval;
    try {
      approval = await this.approvals.consume({
        approvalId: input.approvalId,
        operationId: input.operationId,
        payloadHash: payloadHash(row),
        targetService: 'svc-notify',
        targetId: row.id,
        expectedVersion: String(row.version),
      });
    } catch {
      return fail('notify.notice_approval_spent');
    }
    if (approval.actionType !== NOTICE_PUBLISH_ACTION) return fail('notify.notice_approval_spent');
    if (fourEyesRefused(approval, publisherId)) {
      await this.store.recordApproval(input.approvalId, row.id, publisherId, 'refused_same_operator');
      return fail('notify.notice_publish_same_operator');
    }
    const recorded = await this.store.recordApproval(input.approvalId, row.id, publisherId, 'published');
    if (recorded === 'exists') return fail('notify.notice_approval_spent');
    try {
      await this.store.markPublished(row.id, {
        publishedAt: this.now(),
        approvalId: input.approvalId,
        publishClientRequestId: input.clientRequestId,
      });
    } catch (err) {
      if (err instanceof NoticeError) return fail(err.code);
      throw err;
    }
    const published = await this.store.findById(row.id);
    if (!published) return fail('notify.notice_not_found');
    const wire = toNoticeWire(published);
    await this.commands.put(publisherId, 'publishNotice', input.clientRequestId, { ok: true, notice: wire } satisfies PublishReplay);
    if (!forEveryone(published)) return wire;
    void this.onPublished(published).catch(() => console.error('notify.notice_fanout_failed', published.id));
    return wire;
  }
}
export { NOTICE_KINDS, INCIDENT_PHASES, STATUS_COMPONENT_PATTERN };
