import 'server-only';
import {
  TRADE_BUILDER_RECOVERY,
  TRADE_BUILDER_RECOVERY_RECORD,
  TRADE_BUILDER_RECOVERY_WITHDRAW,
} from '@intafaced/contracts/trade-builder-mode-procedures';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import type { Outcome } from './outcome';
import type { BuilderRecoveryView } from './builder-recovery-model';

const parse = (raw: unknown): BuilderRecoveryView | null => {
  const parsed = TRADE_BUILDER_RECOVERY.output.safeParse(raw);
  return parsed.success ? parsed.data : null;
};

export function readBuilderRecovery(ctx: TradeCtx): Promise<Outcome<BuilderRecoveryView>> {
  return edgeCall(ctx, trpcSpec('trade', TRADE_BUILDER_RECOVERY.path, 'query', undefined, parse));
}

export function recordBuilderRecovery(
  ctx: TradeCtx,
  input: { method: string; lastTestedAt: string },
): Promise<Outcome<BuilderRecoveryView>> {
  return edgeCall(ctx, trpcSpec('trade', TRADE_BUILDER_RECOVERY_RECORD.path, 'mutation', input, parse));
}

export function withdrawBuilderRecovery(ctx: TradeCtx, input: { recordId: string }): Promise<Outcome<BuilderRecoveryView>> {
  return edgeCall(ctx, trpcSpec('trade', TRADE_BUILDER_RECOVERY_WITHDRAW.path, 'mutation', input, parse));
}
