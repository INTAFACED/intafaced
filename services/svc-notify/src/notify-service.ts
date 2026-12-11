import { createHmac, randomInt } from 'node:crypto';
import type { InsertNotificationInput, ListQuery, ListResult, Notification, NotifyStore, SystemNoticeInput } from './store.js';
import { OwnedRecentCursorError, type ChannelTarget, type DeliveryRecord, type DeliveryStore, type TargetStore } from './channel-store.js';
import type { DispatchReport, NotificationDispatcher } from './dispatch.js';
import type { ChannelRegistry, ChannelStatus } from './channels/registry.js';
import { ChannelRefusal, type OutOfAppChannel, type RefusalCode } from './channels/channel.js';
import { normaliseLocale, renderVerification } from './channels/render.js';
import { withNotifySpan } from './tracing.js';
import type { ChannelMutePrefs, MuteStore, MuteableChannel } from './preferences/mute.js';
import type { AccountPrefs, HoldStore } from './preferences/account.js';
import type { CategoryPrefs } from './preferences/categories.js';
import {
  RecentDeliveriesError,
  clampRecentDeliveriesLimit,
  decodeRecentCursor,
  encodeRecentCursor,
  recentDeliveryWire,
} from './preferences/recent.js';
import type { NoticeBoard } from './notices/board.js';
import type { ChannelSettings } from './ops-config/channel-settings.js';
import type { MessageTemplates } from './ops-config/templates.js';
import type { ContactPolicy } from './ops-config/contact-policy.js';
import { TargetRateLimiter, type TargetRateLimiterPort } from './target-rate-limit.js';
import {
  QUARANTINE_THRESHOLD_UNSET,
  assertReleaseReason,
  type RecipientHealthStore,
  type RecipientRow,
  type RecipientState,
  type ReleaseResult,
} from './recipient-health.js';

export type CreateNotificationInput = InsertNotificationInput & {
  readonly outOfApp?: boolean;
  readonly askedChannels?: readonly OutOfAppChannel[];
  readonly onlyAsked?: boolean;
};

export interface CreateResult {
  inserted: boolean;
  notification: Notification | null;
  dispatch: DispatchReport | null;
}

export type RegisterOutcome =
  | { status: 'sent'; channel: OutOfAppChannel; expiresAt: Date }
  | { status: 'refused'; channel: OutOfAppChannel; code: RefusalCode; expiresAt: Date }
  | { status: 'failed'; channel: OutOfAppChannel; detail: string; expiresAt: Date };

/**
 * Verify outcomes. `refused` is rate-limit (named code); `rejected` is wrong /
 * expired / spent code — one answer on purpose so existence is not leaked.
 */
export type VerifyOutcome = { status: 'verified' } | { status: 'rejected' } | { status: 'refused'; code: RefusalCode };

export interface NotifyServiceOptions {
  readonly fanoutEnabled: boolean;
  readonly verifyTtlMinutes?: number;
  readonly verifyCodePepper?: string;
  readonly targetRateLimiter?: TargetRateLimiterPort;
}

export const NOTIFY_VERIFY_TTL_UNSET = 'notify.verify_ttl_unset' as const;

export const NOTIFY_ANNOUNCEMENT_UNSET = 'notify.announcement_unset' as const;

export class NotifyAnnouncementUnsetError extends Error {
  readonly code = NOTIFY_ANNOUNCEMENT_UNSET;
  readonly missingPiece = 'content' as const;
  readonly slot = null;

  constructor() {
    super('A public announcement is refused. The missing piece is content.');
    this.name = 'NotifyAnnouncementUnsetError';
  }
}

export function readPublicAnnouncement(): never {
  throw new NotifyAnnouncementUnsetError();
}

export const NOTIFY_LIST_LIMIT_UNSET = 'notify.list_limit_unset' as const;

export class NotifyListLimitUnsetError extends Error {
  readonly code = NOTIFY_LIST_LIMIT_UNSET;
  constructor() {
    super(NOTIFY_LIST_LIMIT_UNSET);
    this.name = 'NotifyListLimitUnsetError';
  }
}

export function assertNotifyListLimit(limit: number | null | undefined): number {
  if (limit === undefined || limit === null || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new NotifyListLimitUnsetError();
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new NotifyListLimitUnsetError();
  }
  return Math.min(100, n);
}

export const NOTIFY_OPERATOR_DELIVERIES_LIMIT_UNSET = 'notify.operator_deliveries_limit_unset' as const;

export class NotifyOperatorDeliveriesLimitUnsetError extends Error {
  readonly code = NOTIFY_OPERATOR_DELIVERIES_LIMIT_UNSET;
  constructor() {
    super(NOTIFY_OPERATOR_DELIVERIES_LIMIT_UNSET);
    this.name = 'NotifyOperatorDeliveriesLimitUnsetError';
  }
}

export function assertOperatorDeliveriesLimit(limit: number | null | undefined): number {
  if (limit === undefined || limit === null || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new NotifyOperatorDeliveriesLimitUnsetError();
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new NotifyOperatorDeliveriesLimitUnsetError();
  }
  return Math.min(200, n);
}

export class NotifyVerifyTtlUnsetError extends Error {
  readonly code = NOTIFY_VERIFY_TTL_UNSET;
  constructor() {
    super('NOTIFY_VERIFY_TTL_MINUTES is unset. Blank refuses — never 15. Owner must set an integer 1..120 (15 is allowed if explicit).');
    this.name = 'NotifyVerifyTtlUnsetError';
  }
}

export function publishedVerifyTtlMinutes(minutes: number | null | undefined): number {
  if (minutes == null || !Number.isInteger(minutes) || minutes < 1 || minutes > 120) {
    throw new NotifyVerifyTtlUnsetError();
  }
  return minutes;
}

export const NOTIFY_VERIFY_CODE_PEPPER_UNSET = 'notify.verify_code_pepper_unset' as const;

export class NotifyVerifyCodePepperUnsetError extends Error {
  readonly code = NOTIFY_VERIFY_CODE_PEPPER_UNSET;
  constructor() {
    super('NOTIFY_VERIFY_CODE_PEPPER is unset. Blank refuses — no default pepper.');
    this.name = 'NotifyVerifyCodePepperUnsetError';
  }
}

export function publishedVerifyCodePepper(pepper: string | null | undefined): string {
  if (typeof pepper !== 'string' || pepper.trim() === '') {
    throw new NotifyVerifyCodePepperUnsetError();
  }
  return pepper;
}

export interface NotifyServiceDeps {
  readonly targets: TargetStore;
  readonly deliveries: DeliveryStore;
  readonly channels: ChannelRegistry;
  readonly dispatcher: NotificationDispatcher;
  readonly muteStore?: MuteStore;
  readonly account?: AccountPrefs;
  readonly categories?: CategoryPrefs;
  readonly holds?: HoldStore;
  readonly notices?: NoticeBoard;
  readonly channelSettings?: ChannelSettings;
  readonly templates?: MessageTemplates;
  readonly contactPolicy?: ContactPolicy;
  readonly recipientHealth?: RecipientHealthStore;
  readonly quarantineThreshold?: number | null;
}

function hashCode(code: string, pepper: string): string {
  return createHmac('sha256', publishedVerifyCodePepper(pepper)).update(code).digest('hex');
}

function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export class NotifyService {
  private readonly targetRateLimiter: TargetRateLimiterPort;

  constructor(
    private readonly store: NotifyStore,
    private readonly options: NotifyServiceOptions = { fanoutEnabled: true },
    private readonly deps?: NotifyServiceDeps,
  ) {
    this.targetRateLimiter = options.targetRateLimiter ?? new TargetRateLimiter();
  }

  get fanoutEnabled(): boolean {
    return this.options.fanoutEnabled;
  }

  async create(input: CreateNotificationInput): Promise<CreateResult> {
    return withNotifySpan('notify.create', { op: 'create', kind: input.kind, sourceSubject: input.sourceSubject }, async (span) => {
      if (!this.options.fanoutEnabled) {
        span.setAttribute('intafaced.notify.fanout_enabled', false);
        return { inserted: false, notification: null, dispatch: null };
      }
      span.setAttribute('intafaced.notify.fanout_enabled', true);

      const { outOfApp = true, askedChannels, onlyAsked, ...rowInput } = input;
      const result = await this.store.insert(rowInput);
      span.setAttribute('intafaced.notify.inserted', result.inserted);
      span.setAttribute('intafaced.notify.out_of_app', outOfApp);

      if (!this.deps) return { inserted: result.inserted, notification: result.notification, dispatch: null };

      const row = result.notification ?? (await this.store.findBySource(input.userId, input.sourceSubject, input.sourceIdempotencyKey));
      if (!row) return { inserted: result.inserted, notification: result.notification, dispatch: null };

      const dispatch = await this.deps.dispatcher.dispatch(row, {
        outOfApp,
        ...(askedChannels ? { asked: askedChannels } : {}),
        ...(onlyAsked ? { only: true } : {}),
      });
      return { inserted: result.inserted, notification: result.notification, dispatch };
    });
  }

  async findBySource(userId: string, sourceSubject: string, sourceIdempotencyKey: string): Promise<Notification | null> {
    return this.store.findBySource(userId, sourceSubject, sourceIdempotencyKey);
  }

  async createSystemNotice(input: SystemNoticeInput): Promise<{ inserted: boolean }> {
    if (!this.options.fanoutEnabled) return { inserted: false };
    return this.store.insertSystemNotice(input);
  }

  list(query: ListQuery): Promise<ListResult> {
    return withNotifySpan('notify.list', { op: 'list' }, async (span) => {
      span.setAttribute('intafaced.notify.unread_only', query.unreadOnly);
      span.setAttribute('intafaced.notify.limit', query.limit);
      const result = await this.store.list(query);
      span.setAttribute('intafaced.notify.item_count', result.items.length);
      return result;
    });
  }

  unreadCount(userId: string): Promise<number> {
    return withNotifySpan('notify.unreadCount', { op: 'unreadCount' }, async (span) => {
      const count = await this.store.unreadCount(userId);
      span.setAttribute('intafaced.notify.unread_count', count);
      return count;
    });
  }

  markRead(userId: string, ids: readonly string[]): Promise<number> {
    return withNotifySpan('notify.markRead', { op: 'markRead' }, async (span) => {
      span.setAttribute('intafaced.notify.id_count', ids.length);
      const marked = await this.store.markRead(userId, ids);
      span.setAttribute('intafaced.notify.marked', marked);
      return marked;
    });
  }

  markAllRead(userId: string): Promise<number> {
    return withNotifySpan('notify.markAllRead', { op: 'markAllRead' }, async (span) => {
      const marked = await this.store.markAllRead(userId);
      span.setAttribute('intafaced.notify.marked', marked);
      return marked;
    });
  }

  /**
   * Configured vs unprobed vs not wired.
   *
   * Exposed to the user on purpose. Someone who registered a phone number is
   * entitled to know SMS is not wired rather than wondering why nothing arrives,
   * and an operator gets the same answer from `/ready` without reading code.
   * URL+token is `configured` + `channel.unprobed`, never `available`.
   */
  channelStatus(): readonly ChannelStatus[] {
    return this.deps?.channels.status() ?? [];
  }

  listTargets(userId: string): Promise<ChannelTarget[]> {
    return withNotifySpan('notify.listTargets', { op: 'listTargets' }, async () => (this.deps ? this.deps.targets.list(userId) : []));
  }

  async registerTarget(input: { userId: string; channel: OutOfAppChannel; address: string; locale: string }): Promise<RegisterOutcome> {
    return withNotifySpan('notify.registerTarget', { op: 'registerTarget' }, async (span) => {
      span.setAttribute('intafaced.notify.channel', input.channel);
      if (!this.deps) throw new Error('svc-notify was constructed without channel dependencies');

      const ttlMinutes = publishedVerifyTtlMinutes(this.options.verifyTtlMinutes);
      const pepper = publishedVerifyCodePepper(this.options.verifyCodePepper);
      const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);

      if (!(await this.targetRateLimiter.tryTake(input.userId, input.channel, 'register'))) {
        span.setAttribute('intafaced.notify.rate_limited', true);
        return {
          status: 'refused',
          channel: input.channel,
          code: 'channel.register_rate_limited',
          expiresAt,
        };
      }

      const locale = normaliseLocale(input.locale);
      const code = newCode();

      await this.deps.targets.upsert({
        userId: input.userId,
        channel: input.channel,
        address: input.address,
        locale,
        verifyTokenHash: hashCode(code, pepper),
        verifyExpiresAt: expiresAt,
      });

      const copy = renderVerification(locale, code, ttlMinutes);
      const adapter = this.deps.channels.get(input.channel);

      try {
        await adapter.deliver({
          notificationId: `verify:${input.userId}:${input.channel}`,
          userId: input.userId,
          channel: input.channel,
          kind: 'notify.channel.verify',
          severity: 'action',
          titleKey: 'notify.channel.verify.title',
          bodyKey: 'notify.channel.verify.body',
          title: copy.title,
          body: copy.body,
          href: null,
          locale,
          address: input.address,
          idempotencyKey: `verify:${input.userId}:${input.channel}:${expiresAt.getTime()}`,
        });
        span.setAttribute('intafaced.notify.verify_sent', true);
        return { status: 'sent', channel: input.channel, expiresAt };
      } catch (err) {
        span.setAttribute('intafaced.notify.verify_sent', false);
        if (err instanceof ChannelRefusal) return { status: 'refused', channel: input.channel, code: err.code, expiresAt };
        return { status: 'failed', channel: input.channel, detail: err instanceof Error ? err.message : String(err), expiresAt };
      }
    });
  }

  async verifyTarget(userId: string, channel: OutOfAppChannel, code: string): Promise<VerifyOutcome> {
    return withNotifySpan('notify.verifyTarget', { op: 'verifyTarget' }, async (span) => {
      span.setAttribute('intafaced.notify.channel', channel);
      if (!this.deps) return { status: 'rejected' };

      const pepper = publishedVerifyCodePepper(this.options.verifyCodePepper);
      if (!(await this.targetRateLimiter.tryTake(userId, channel, 'verify'))) {
        span.setAttribute('intafaced.notify.rate_limited', true);
        return { status: 'refused', code: 'channel.verify_rate_limited' };
      }

      const verified = await this.deps.targets.markVerified(userId, channel, hashCode(code, pepper), new Date());
      span.setAttribute('intafaced.notify.verified', verified);
      return verified ? { status: 'verified' } : { status: 'rejected' };
    });
  }

  removeTarget(userId: string, channel: OutOfAppChannel): Promise<boolean> {
    return withNotifySpan('notify.removeTarget', { op: 'removeTarget' }, async () =>
      this.deps ? this.deps.targets.remove(userId, channel) : false,
    );
  }

  async deliveriesFor(userId: string, notificationId: string): Promise<DeliveryRecord[]> {
    return withNotifySpan('notify.deliveries', { op: 'deliveries' }, async () => {
      if (!this.deps) return [];
      const own = await this.store.findById(userId, notificationId);
      if (!own) return [];
      return this.deps.deliveries.listForNotification(notificationId);
    });
  }

  async operatorDeliveryOutcomes(limit?: number, status?: DeliveryRecord['status']): Promise<DeliveryRecord[]> {
    const cap = assertOperatorDeliveriesLimit(limit);
    return withNotifySpan('notify.operatorDeliveries', { op: 'operatorDeliveries' }, async () => {
      if (!this.deps) return [];
      return this.deps.deliveries.listRecent(cap, status);
    });
  }

  async operatorDeliveryAggregates(): Promise<{
    asOf: string;
    total: number;
    byStatus: Record<DeliveryRecord['status'], number>;
    byChannel: Record<string, number>;
  }> {
    if (!this.deps) {
      throw new Error('notify.delivery_store_unconfigured: delivery rows are not wired, so no aggregate is returned');
    }
    const counts = await this.deps.deliveries.aggregate();
    return { asOf: new Date().toISOString(), ...counts };
  }

  async operatorRecipients(
    state: RecipientState,
    limit?: number,
  ): Promise<{ items: readonly RecipientRow[]; threshold: number | null; thresholdCode: typeof QUARANTINE_THRESHOLD_UNSET | null }> {
    const cap = assertOperatorDeliveriesLimit(limit);
    const threshold = this.deps?.quarantineThreshold ?? null;
    const items = this.deps?.recipientHealth ? await this.deps.recipientHealth.list(state, cap) : [];
    return { items, threshold, thresholdCode: threshold === null ? QUARANTINE_THRESHOLD_UNSET : null };
  }

  async operatorReleaseRecipient(
    actorId: string,
    input: { userId: string; channel: 'email' | 'push' | 'sms'; reason: string; reasonId: string },
  ): Promise<ReleaseResult> {
    const reason = assertReleaseReason(input.reason);
    if (!this.deps?.recipientHealth) throw new Error('notify.recipient_health_unconfigured');
    return this.deps.recipientHealth.release({ ...input, reason, actorId, now: new Date() });
  }

  async getMutePrefs(userId: string): Promise<ChannelMutePrefs> {
    if (!this.deps?.muteStore) return { muted: new Set() };
    return this.deps.muteStore.get(userId);
  }

  async setChannelMute(userId: string, channel: MuteableChannel, muted: boolean): Promise<ChannelMutePrefs> {
    const store = this.deps?.muteStore;
    if (!store) {
      throw new Error('Mute preferences store is not configured');
    }
    return store.setMuted(userId, channel, muted);
  }

  async listMutePrefs(userId: string): Promise<{ channel: MuteableChannel; muted: boolean }[]> {
    const prefs = await this.getMutePrefs(userId);
    return (['email', 'push', 'sms'] as const).map((channel) => ({
      channel,
      muted: prefs.muted.has(channel),
    }));
  }

  get account(): AccountPrefs | null {
    return this.deps?.account ?? null;
  }

  get categories(): CategoryPrefs | null {
    return this.deps?.categories ?? null;
  }

  get holds(): HoldStore | null {
    return this.deps?.holds ?? null;
  }

  get notices(): NoticeBoard | null {
    return this.deps?.notices ?? null;
  }

  get channelSettings(): ChannelSettings | null {
    return this.deps?.channelSettings ?? null;
  }

  get templates(): MessageTemplates | null {
    return this.deps?.templates ?? null;
  }

  get contactPolicy(): ContactPolicy | null {
    return this.deps?.contactPolicy ?? null;
  }

  async recentDeliveries(userId: string, limit: number, cursor: string | null) {
    const cap = clampRecentDeliveriesLimit(limit);
    const empty = { rows: [], counts: { sent: 0, refused: 0, failed: 0 }, nextCursor: null as string | null };
    if (!this.deps) return empty;
    const beforeId = cursor ? decodeRecentCursor(cursor) : null;
    let fetched;
    try {
      fetched = await this.deps.deliveries.listOwnedRecent({
        userId,
        limit: cap + 1,
        beforeId,
        belongsTo: async (notificationId) => (await this.store.findById(userId, notificationId)) !== null,
      });
    } catch (err) {
      if (err instanceof OwnedRecentCursorError) throw new RecentDeliveriesError('notify.recent_deliveries_cursor_invalid');
      throw err;
    }
    const page = fetched.slice(0, cap);
    const rows = page.flatMap((row) => {
      const wire = recentDeliveryWire(row);
      return wire ? [wire] : [];
    });
    const last = page[page.length - 1];
    return {
      rows,
      counts: {
        sent: rows.filter((row) => row.outcome === 'sent').length,
        refused: rows.filter((row) => row.outcome === 'refused').length,
        failed: rows.filter((row) => row.outcome === 'failed').length,
      },
      nextCursor: fetched.length > cap && last ? encodeRecentCursor(last) : null,
    };
  }
}
