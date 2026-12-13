import type { QuantNotifyChannel } from '@intafaced/contracts';

export interface StoredAlert {
  readonly id: string;
  readonly accountId: string;
  readonly strategyId: string;
  readonly strategyVersion: number;
  readonly template: string;
  readonly key: string;
  readonly createdAt: string;
}

export interface StoredNotifySettings {
  readonly channels: readonly QuantNotifyChannel[];
  readonly updatedAt: string;
}

export interface NotifyRepository {
  settings(input: { readonly accountId: string; readonly strategyId: string }): Promise<StoredNotifySettings | null>;
  saveSettings(input: {
    readonly accountId: string;
    readonly strategyId: string;
    readonly channels: readonly QuantNotifyChannel[];
  }): Promise<StoredNotifySettings>;
  createAlert(input: Omit<StoredAlert, 'id' | 'createdAt'>): Promise<StoredAlert>;
  alerts(input: { readonly accountId: string; readonly strategyId: string; readonly limit: number }): Promise<readonly StoredAlert[]>;
  sweepAlerts(input: { readonly after: string | null; readonly limit: number }): Promise<readonly StoredAlert[]>;
  announced(input: { readonly alertId: string; readonly runId: string }): Promise<ReadonlySet<number>>;
  markAnnounced(input: { readonly alertId: string; readonly runId: string; readonly seq: number; readonly eventId: string }): Promise<void>;
}
