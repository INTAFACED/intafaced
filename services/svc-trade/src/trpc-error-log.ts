import { hostOnly, messageOf } from '@intafaced/feature-kit';
import type { TRPCError } from '@trpc/server';
import { getHTTPStatusCodeFromError } from '@trpc/server/http';

export interface TrpcFaultLogger {
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface TrpcFaultInfo {
  readonly path: string | undefined;
  readonly type: string;
  readonly error: TRPCError;
}

export function safeErrorFields(err: unknown): { name: string; message: string; code?: string; stack?: string } {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return {
      name: err.name,
      message: messageOf(err),
      ...(typeof code === 'string' || typeof code === 'number' ? { code: String(code) } : {}),
      ...(err.stack ? { stack: hostOnly(err.stack) } : {}),
    };
  }
  return { name: 'NonError', message: typeof err === 'string' ? hostOnly(err) : 'non-error value thrown' };
}

export function logTrpcServerFault(log: TrpcFaultLogger, info: TrpcFaultInfo): void {
  if (getHTTPStatusCodeFromError(info.error) < 500) return;
  const root = info.error.cause ?? info.error;
  log.error({ err: safeErrorFields(root), path: info.path, type: info.type }, 'trpc procedure failed');
}
