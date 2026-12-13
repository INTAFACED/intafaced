import { TRPCError } from '@intafaced/contracts/trpc';
import { PayError } from '../payment-service.js';

export function toPayfacTrpcError(err: unknown): unknown {
  if (err instanceof PayError) {
    return new TRPCError({ code: 'FORBIDDEN', message: `${err.code}: ${err.message}`, cause: err });
  }
  return err;
}
