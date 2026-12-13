import { TRPCError } from '@intafaced/contracts/trpc';

export type MerchantOpsErrorKind = 'not_found' | 'forbidden' | 'bad_request' | 'conflict' | 'precondition' | 'unavailable';

export class MerchantOpsError extends Error {
  constructor(
    readonly code: `pay.${string}`,
    readonly kind: MerchantOpsErrorKind,
    options?: ErrorOptions,
  ) {
    super(code, options);
    this.name = 'MerchantOpsError';
  }
}

const TRPC_CODE = {
  not_found: 'NOT_FOUND',
  forbidden: 'FORBIDDEN',
  bad_request: 'BAD_REQUEST',
  conflict: 'CONFLICT',
  precondition: 'PRECONDITION_FAILED',
  unavailable: 'SERVICE_UNAVAILABLE',
} as const satisfies Record<MerchantOpsErrorKind, string>;

export async function wrapOps<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof MerchantOpsError) {
      throw new TRPCError({ code: TRPC_CODE[error.kind], message: error.code, cause: error });
    }
    throw error;
  }
}
