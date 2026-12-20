import { router, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import {
  PAY_FOUNDER_ADMIN_PROVIDER_TERMS_HISTORY,
  PAY_FOUNDER_ADMIN_PROVIDER_TERMS_LIST,
  PAY_FOUNDER_ADMIN_PROVIDER_TERMS_QUOTE,
  PAY_FOUNDER_ADMIN_PROVIDER_TERMS_SET,
  PROVIDER_TERMS_SET_REFUSALS,
  PROVIDER_TERMS_USE_REFUSALS,
  type ProviderTermsRefusalCode,
} from '@intafaced/contracts/pay-provider-terms-procedures';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import type { FounderAuthority } from '../founder-authority.js';
import { founderProcedure } from '../namespaces/founder-procedure.js';
import { founderActorOf as actorOf, makeTrpcWrap, mapPayDomainError } from '../namespaces/trpc-domain-error.js';
import { ProviderTermsError } from './errors.js';
import { ProviderTermsService } from './service.js';
import { PostgresProviderTermsStore, type ProviderTermsStore } from './store.js';

const KIND: Readonly<Record<ProviderTermsRefusalCode, TRPCError['code']>> = {
  ...PROVIDER_TERMS_SET_REFUSALS,
  ...PROVIDER_TERMS_USE_REFUSALS,
};

export const providerTermsToTrpcError = mapPayDomainError(ProviderTermsError, KIND);

const wrap = makeTrpcWrap(providerTermsToTrpcError);

export const providerTermsRefusal: RefusalOf = (err) =>
  err instanceof TRPCError && err.cause instanceof ProviderTermsError ? { code: err.cause.code, error: err } : undefined;

export interface ProviderTermsMountDeps {
  sql?: Sql;
  store?: ProviderTermsStore;
}

export function createProviderTermsRouter(deps: ProviderTermsMountDeps & { founderAuthority: FounderAuthority }) {
  const founder = founderProcedure(deps.founderAuthority);
  const store = deps.store ?? (deps.sql ? new PostgresProviderTermsStore(deps.sql) : undefined);
  if (!store) throw new Error('createProviderTermsRouter needs a store or a database');
  const service = new ProviderTermsService(store);
  const parts = { refusalOf: providerTermsRefusal, founder };
  return router({
    list: mountRecord(PAY_FOUNDER_ADMIN_PROVIDER_TERMS_LIST, () => wrap(() => service.list()), parts),
    history: mountRecord(
      PAY_FOUNDER_ADMIN_PROVIDER_TERMS_HISTORY,
      ({ input }) => wrap(() => service.history(input.providerId, input.limit)),
      parts,
    ),
    set: mountRecord(PAY_FOUNDER_ADMIN_PROVIDER_TERMS_SET, ({ ctx, input }) => wrap(() => service.set(actorOf(ctx), input)), parts),
    quote: mountRecord(PAY_FOUNDER_ADMIN_PROVIDER_TERMS_QUOTE, ({ input }) => wrap(() => service.quote(input)), parts),
  });
}
