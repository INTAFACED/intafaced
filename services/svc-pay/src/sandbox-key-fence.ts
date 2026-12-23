import type { Principal } from '@intafaced/auth';
import { TRPCError } from '@intafaced/contracts/trpc';

/** Nothing here keeps a sandbox apart from live records, so a sandbox API key makes no call at all. */
export function refuseSandboxKeyCalls<C extends { principal: Principal | null }>(ctx: C): C {
  if (ctx.principal?.key_env !== 'sandbox') return ctx;
  throw new TRPCError({
    code: 'FORBIDDEN',
    message: 'pay.sandbox_key_refused: A sandbox API key cannot make this call. Use a live key. NOTHING WAS ATTEMPTED.',
  });
}
