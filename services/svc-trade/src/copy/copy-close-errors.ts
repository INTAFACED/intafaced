import { TRPCError } from '@intafaced/contracts/trpc';

const COPY_CLOSE_ERROR_STATUS = {
  'trade.copy_close_qty_exceeds': 'BAD_REQUEST',
  'trade.copy_close_qty_invalid': 'BAD_REQUEST',
  'trade.copy_position_not_found': 'NOT_FOUND',
  'trade.copy_position_closed': 'PRECONDITION_FAILED',
  'trade.copy_close_unavailable': 'PRECONDITION_FAILED',
  'trade.copy_close_conflict': 'CONFLICT',
} as const satisfies Record<string, TRPCError['code']>;

export type CopyCloseErrorCode = keyof typeof COPY_CLOSE_ERROR_STATUS;

export class CopyCloseError extends Error {
  constructor(
    message: string,
    readonly code: CopyCloseErrorCode,
  ) {
    super(message);
    this.name = 'CopyCloseError';
  }
}

export function copyCloseTrpcError(err: unknown): TRPCError | null {
  if (!(err instanceof CopyCloseError)) return null;
  return new TRPCError({ code: COPY_CLOSE_ERROR_STATUS[err.code], message: err.message, cause: err });
}
