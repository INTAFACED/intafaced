import { isNeverMuted, isPushAlwaysKind } from '../channels/channel.js';
import type { ChannelStatus } from '../channels/registry.js';
import type { CommandLog } from './account.js';
import type { MuteableChannel } from './mute.js';

const NOTIFY_CATEGORIES = ['security', 'orders', 'price_alerts', 'promotions', 'news', 'status'] as const;
export type NotifyCategory = (typeof NOTIFY_CATEGORIES)[number];

export type SwitchableCategory = Exclude<NotifyCategory, 'security'>;

const CATEGORY_CHANNELS = ['email', 'push', 'sms', 'in_app'] as const;
export type CategoryChannel = (typeof CATEGORY_CHANNELS)[number];

export type StoredChannel = MuteableChannel | 'in_app';

export type NotConnectedCode = 'vendor.email' | 'vendor.push' | 'vendor.sms';

const NOT_CONNECTED: Record<MuteableChannel, NotConnectedCode> = {
  email: 'vendor.email',
  push: 'vendor.push',
  sms: 'vendor.sms',
};

export type CategoryPrefCode = 'notify.category_unknown' | 'notify.category_channel_unknown';

export class CategoryPrefError extends Error {
  constructor(readonly code: CategoryPrefCode) {
    super(code);
    this.name = 'CategoryPrefError';
  }
}

export type CategoryPrefRow = {
  readonly category: NotifyCategory;
  readonly channel: CategoryChannel;
  readonly enabled: boolean;
  readonly locked: boolean;
  readonly configured: boolean;
  readonly notConnected: NotConnectedCode | null;
};

export type CategoryPrefResult = {
  readonly rows: readonly CategoryPrefRow[];
  readonly locked: boolean;
};

function isNotifyCategory(value: string): value is NotifyCategory {
  return (NOTIFY_CATEGORIES as readonly string[]).includes(value);
}

function isCategoryChannel(value: string): value is CategoryChannel {
  return (CATEGORY_CHANNELS as readonly string[]).includes(value);
}

const WAITS = 'trade.wait.';

export function categoryFromKind(kind: string): NotifyCategory | null {
  // An order that waits is something they asked us to watch, as an alert is.
  if (kind.startsWith(WAITS)) return 'price_alerts';
  // Somebody who has their phone could loosen what protects their money, and must not be able to switch the word about it off.
  if (kind.startsWith('money.guard.') || isNeverMuted(kind)) return 'security';
  const prefix = kind.split('.')[0] ?? '';
  switch (prefix) {
    case 'identity':
    case 'notify':
      return 'security';
    case 'trade':
    case 'p2p':
    case 'pay':
    case 'bank':
    case 'money':
    case 'token':
    case 'agents':
      return 'orders';
    case 'alert':
      return 'price_alerts';
    case 'promo':
      return 'promotions';
    case 'news':
      return 'news';
    case 'status':
      return 'status';
    default:
      return null;
  }
}

function categoryCellLocked(category: NotifyCategory): boolean {
  return category === 'security';
}

export interface CategoryPrefStore {
  get(userId: string, category: SwitchableCategory, channel: StoredChannel): Promise<boolean>;
  list(userId: string): Promise<ReadonlyArray<{ category: SwitchableCategory; channel: StoredChannel; enabled: boolean }>>;
  set(userId: string, category: SwitchableCategory, channel: StoredChannel, enabled: boolean): Promise<{ changed: boolean }>;
}

export class CategoryPrefs {
  constructor(
    private readonly store: CategoryPrefStore,
    private readonly commands: CommandLog,
    private readonly channelStatus: () => readonly ChannelStatus[],
  ) {}

  async rows(userId: string): Promise<readonly CategoryPrefRow[]> {
    const stored = await this.store.list(userId);
    const configured = new Map(this.channelStatus().map((row) => [row.channel, row.configured]));
    const out: CategoryPrefRow[] = [];
    for (const category of NOTIFY_CATEGORIES) {
      for (const channel of CATEGORY_CHANNELS) {
        const locked = categoryCellLocked(category);
        const isConfigured = channel === 'in_app' ? true : (configured.get(channel) ?? false);
        const match = locked ? undefined : stored.find((row) => row.category === category && row.channel === channel);
        out.push({
          category,
          channel,
          enabled: locked ? true : match?.enabled !== false,
          locked,
          configured: isConfigured,
          notConnected: channel === 'in_app' || isConfigured ? null : NOT_CONNECTED[channel],
        });
      }
    }
    return out;
  }

  async set(
    userId: string,
    input: { category: string; channel: string; enabled: boolean; clientRequestId: string },
  ): Promise<CategoryPrefResult> {
    const replay = await this.commands.find(userId, 'setCategoryPref', input.clientRequestId);
    if (replay) return replay as CategoryPrefResult;
    if (!isNotifyCategory(input.category)) throw new CategoryPrefError('notify.category_unknown');
    if (!isCategoryChannel(input.channel)) throw new CategoryPrefError('notify.category_channel_unknown');
    const locked = categoryCellLocked(input.category);
    if (!locked) {
      await this.store.set(userId, input.category as SwitchableCategory, input.channel, input.enabled);
    }
    const result: CategoryPrefResult = { rows: await this.rows(userId), locked };
    await this.commands.put(userId, 'setCategoryPref', input.clientRequestId, result);
    return result;
  }

  async allows(userId: string, kind: string, channel: StoredChannel): Promise<boolean> {
    const category = categoryFromKind(kind);
    if (!category || category === 'security') return true;
    // Whoever switches fills off still hears of a trade in danger, and an order that asks for their word always stands in the app.
    if (channel === 'push' ? isPushAlwaysKind(kind) : channel === 'in_app' && kind.startsWith(WAITS)) return true;
    return this.store.get(userId, category, channel);
  }
}
