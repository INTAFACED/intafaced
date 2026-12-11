import { TRPCError } from '@intafaced/contracts/trpc';
import type { RefusalOf } from '@intafaced/contracts/procedure-mount';

export const protocolRefusal: RefusalOf = (err) => {
  if (!(err instanceof TRPCError)) return undefined;
  const code = (err.cause as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? { code, error: err } : undefined;
};
