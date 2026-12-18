import { MemorySeenStore, idempotent, type EventBus, type SeenStore, type Subscription } from '@intafaced/events';
import type { Sql } from './blueprint-profile.js';
import { applyBlueprintCreated, applyBlueprintDeleted } from './blueprint-profile.js';
import type { RankService } from './rank/rank-service.js';

export async function subscribeBlueprintProfileEvents(
  bus: EventBus,
  sql: Sql,
  store: SeenStore = new MemorySeenStore(),
): Promise<Subscription[]> {
  const created = await bus.subscribe(
    'blueprintCreated',
    idempotent(
      async (payload, envelope) => {
        await applyBlueprintCreated(sql, {
          userId: payload.userId,
          blueprintId: payload.blueprintId,
          occurredAt: envelope.occurredAt,
        });
      },
      store,
      'svc-identity-blueprint-profile',
    ),
    { durable: 'identity-blueprint-created' },
  );

  const deleted = await bus.subscribe(
    'blueprintDeleted',
    idempotent(
      async (payload, envelope) => {
        await applyBlueprintDeleted(sql, {
          userId: payload.userId,
          blueprintId: payload.blueprintId,
          occurredAt: payload.erasedAt ?? envelope.occurredAt,
        });
      },
      store,
      'svc-identity-blueprint-profile',
    ),
    { durable: 'identity-blueprint-deleted' },
  );

  return [created, deleted];
}

export async function subscribeXpEvents(
  bus: EventBus,
  rank: Pick<RankService, 'awardXp'>,
  store: SeenStore = new MemorySeenStore(),
): Promise<Subscription> {
  return bus.subscribe(
    'xpEarned',
    idempotent(
      async (payload, envelope) => {
        await rank.awardXp({
          userId: payload.userId,
          sourceModule: payload.sourceModule,
          action: payload.action,
          xpDelta: payload.xpDelta,
          idempotencyKey: envelope.idempotencyKey,
          ...(payload.meta ? { meta: payload.meta } : {}),
        });
      },
      store,
      'svc-identity-xp',
    ),
    { durable: 'identity-xp-earned' },
  );
}
