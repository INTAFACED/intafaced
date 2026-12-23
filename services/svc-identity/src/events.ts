import { MemorySeenStore, idempotent, type EventBus, type SeenStore, type Subscription } from '@intafaced/events';
import type { RankService } from './rank/rank-service.js';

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
