import { TRPCError } from '@intafaced/contracts/trpc';

export class PayGuardRefusal extends Error {
  constructor(
    readonly code: `pay.guard_${string}`,
    readonly kind: 'refused' | 'unavailable',
  ) {
    super(code);
    this.name = 'PayGuardRefusal';
  }
}

export function guardRefusalToTrpc(err: PayGuardRefusal): TRPCError {
  return new TRPCError({ code: err.kind === 'unavailable' ? 'SERVICE_UNAVAILABLE' : 'FORBIDDEN', message: err.code, cause: err });
}
