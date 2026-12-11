import { TRPCError } from '@intafaced/contracts/trpc';

class PayNotBuiltError extends Error {
  readonly code = 'pay.not_built' as const;
  constructor(readonly procedure: string) {
    super(`${procedure} is not built yet`);
    this.name = 'PayNotBuiltError';
  }
}

export function notBuilt(procedure: string): never {
  const cause = new PayNotBuiltError(procedure);
  throw new TRPCError({ code: 'NOT_IMPLEMENTED', message: `${cause.code}: ${cause.message}`, cause });
}
