import type { Context } from '@intafaced/contracts';
import { middleware, protectedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { MerchantControlError } from '../merchant-account-controls.js';
import type { FounderAuthority } from '../founder-authority.js';

const FOUNDER_MIDDLEWARES = new WeakSet<object>();

export type FounderContext = Context & { founderUserId: string };

export function founderProcedure(authority: FounderAuthority) {
  const guard = async ({ ctx, next }: { ctx: Context; next: (opts: { ctx: FounderContext }) => Promise<never> }) => {
    let founderUserId: string;
    try {
      founderUserId = await authority(ctx);
    } catch (error) {
      if (error instanceof MerchantControlError) {
        if (error.code === 'authority.unavailable') throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: error.code, cause: error });
        throw new TRPCError({ code: error.code === 'mfa.required' ? 'UNAUTHORIZED' : 'FORBIDDEN', message: error.code, cause: error });
      }
      throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'authority.unavailable', cause: error });
    }
    return next({ ctx: { ...ctx, founderUserId } });
  };
  FOUNDER_MIDDLEWARES.add(guard);
  return protectedProcedure.use(middleware(guard as never));
}

interface ProcedureLike {
  _def: { middlewares?: unknown[] };
}
interface RouterLike {
  _def: { procedures: Record<string, unknown> };
}

function isFounderGuarded(procedure: unknown): boolean {
  const mws = (procedure as ProcedureLike)._def?.middlewares;
  if (!Array.isArray(mws)) return false;
  const guardAt = mws.findIndex((m) => typeof m === 'function' && FOUNDER_MIDDLEWARES.has(m));
  if (guardAt < 0) return false;
  const firstInput = mws.findIndex((m) => (m as { _type?: unknown } | null)?._type === 'input');
  return firstInput < 0 || guardAt < firstInput;
}

export function findUnguardedFounderProcedures(routerValue: unknown, prefixes: readonly string[]): string[] {
  const procedures = (routerValue as RouterLike)._def.procedures;
  return Object.keys(procedures)
    .filter((path) => prefixes.some((p) => path.startsWith(p)))
    .filter((path) => !isFounderGuarded(procedures[path]))
    .sort();
}
