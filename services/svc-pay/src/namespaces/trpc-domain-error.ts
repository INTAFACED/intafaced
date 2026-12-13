import { TRPCError } from '@intafaced/contracts/trpc';

export class PayDomainError<C extends string> extends Error {
  constructor(
    readonly code: C,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class PayDetailedDomainError<C extends string> extends PayDomainError<C> {
  constructor(
    code: C,
    message: string,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(code, message);
  }
}

export function mapPayDomainError<C extends string, E extends PayDomainError<C>>(
  ctor: abstract new (...args: never[]) => E,
  kinds: Readonly<Record<C, TRPCError['code']>>,
  format?: (error: E) => string,
): (error: unknown) => unknown {
  return (error: unknown): unknown => {
    if (error instanceof TRPCError) return error;
    if (error instanceof ctor) {
      const message = format ? format(error) : `${error.code}: ${error.message}`;
      return new TRPCError({ code: kinds[error.code], message, cause: error });
    }
    return error;
  };
}

export function makeTrpcWrap(mapError: (error: unknown) => unknown) {
  return async <T>(fn: () => Promise<T> | T): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      throw mapError(error);
    }
  };
}

export function founderActorOf(ctx: unknown): string {
  const id = typeof ctx === 'object' && ctx !== null && 'founderUserId' in ctx ? ctx.founderUserId : undefined;
  if (typeof id !== 'string' || id.trim() === '') throw new TRPCError({ code: 'FORBIDDEN', message: 'operator.denied' });
  return id;
}
