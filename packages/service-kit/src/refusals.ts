import { TRPCError } from '@intafaced/contracts/trpc';

export type RefusalStatus = TRPCError['code'];

export type RefusalDetails = Readonly<Record<string, string>>;

export class RefusalError<C extends string = string> extends Error {
  constructor(
    readonly code: C,
    message: string,
    readonly details?: RefusalDetails,
  ) {
    super(message);
  }
}

export interface RefusalOptions<C extends string> {
  readonly copy?: (code: C) => string | undefined;
}

export interface Refusals<C extends string> {
  readonly codes: readonly C[];
  readonly Error: new (code: C, message?: string, details?: RefusalDetails) => RefusalError<C>;
  refuse(code: C, message?: string, details?: RefusalDetails): never;
  is(err: unknown): err is RefusalError<C>;
  statusOf(code: C): RefusalStatus;
  toTrpc(err: unknown): unknown;
  guard<T>(body: () => T | Promise<T>): Promise<T>;
}

export function defineRefusals<const M extends Record<string, RefusalStatus>>(
  name: string,
  statuses: M,
  options: RefusalOptions<keyof M & string> = {},
): Refusals<keyof M & string> {
  type C = keyof M & string;
  const codes = Object.keys(statuses) as C[];
  if (codes.length === 0) throw new Error(`defineRefusals(${name}): a family needs at least one code`);

  class FamilyError extends RefusalError<C> {
    constructor(code: C, message: string = code, details?: RefusalDetails) {
      if (!Object.hasOwn(statuses, code)) throw new Error(`${name}: "${code}" is not one of this family's codes`);
      super(code, message, details);
      this.name = name;
    }
  }

  const is = (err: unknown): err is RefusalError<C> => err instanceof FamilyError;

  const toTrpc = (err: unknown): unknown => {
    if (!is(err)) return err;
    const words = options.copy?.(err.code);
    return new TRPCError({ code: statuses[err.code]!, message: words ?? `${err.code}: ${err.message}`, cause: err });
  };

  return {
    codes,
    Error: FamilyError,
    refuse(code, message, details) {
      throw new FamilyError(code, message, details);
    },
    is,
    statusOf: (code) => statuses[code]!,
    toTrpc,
    async guard(body) {
      try {
        return await body();
      } catch (err) {
        throw toTrpc(err);
      }
    },
  };
}
