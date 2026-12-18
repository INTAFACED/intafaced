import 'server-only';
import { TRADE_BUILDER_ACCOUNT_MODE } from '@intafaced/contracts/trade-builder-mode-procedures';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import type { Outcome } from './outcome';
import type { BuilderAccountView } from './builder-account-model';

export function readBuilderAccount(ctx: TradeCtx): Promise<Outcome<BuilderAccountView>> {
  return edgeCall(
    ctx,
    trpcSpec('trade', TRADE_BUILDER_ACCOUNT_MODE.path, 'query', undefined, (raw) => {
      const parsed = TRADE_BUILDER_ACCOUNT_MODE.output.safeParse(raw);
      return parsed.success ? parsed.data : null;
    }),
  );
}
