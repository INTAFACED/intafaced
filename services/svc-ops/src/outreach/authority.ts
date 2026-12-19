import type { Context, OperatorAuthority } from '@intafaced/contracts';
import { accountOperatorEntitlementSchema } from '@intafaced/contracts/account-controls';
import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { serviceCallSigner, type ServiceAuthMode } from '@intafaced/contracts/service-auth-http';
import type { ServiceSigner } from '@intafaced/contracts/service-keys';
import { OutreachError } from './config.js';

export type FounderAuthority = (ctx: Context) => Promise<string>;
export function createFounderAuthority(options: {
  identityUrl?: string;
  serviceSecret?: string;
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  fetcher?: typeof fetch;
}): FounderAuthority {
  const sign = serviceCallSigner({
    service: 'svc-ops',
    audience: 'svc-identity',
    legacySecret: options.serviceSecret ?? '',
    s2s: options.s2s,
  });
  return async (ctx) => {
    const p = ctx.principal;
    if (!p || !ctx.forwardedPrincipal || p.kid || p.sub_account || !p.mfa || p.expiresAt.getTime() <= Date.now())
      throw new OutreachError('ops.crm.operator_forbidden');
    const keyed = options.s2s?.mode === 'keypair';
    if (!options.identityUrl || (!keyed && !options.serviceSecret)) throw new OutreachError('ops.crm.authority_unconfigured');
    const body = JSON.stringify({ userId: p.userId });
    const target = new URL(`${options.identityUrl.replace(/\/$/, '')}/trpc/accountControls.operatorEntitlement`);
    try {
      const response = await (options.fetcher ?? fetch)(target.href, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          ...sign(body, { method: 'POST', url: target, contentType: 'application/json', forwarded: ctx.forwardedPrincipal }),
          ...forwardedPrincipalHeaders(ctx),
        },
        body,
        signal: AbortSignal.timeout(3000),
      });
      if (response.status === 401 || response.status === 403) throw new OutreachError('ops.crm.operator_forbidden');
      if (!response.ok) throw new OutreachError('ops.crm.authority_unavailable');
      const envelope: unknown = await response.json();
      const value = envelope as { result?: { data?: unknown } };
      const authority = accountOperatorEntitlementSchema.parse(value.result?.data);
      if (authority.status !== 'enabled' || authority.userId !== p.userId) throw new OutreachError('ops.crm.operator_forbidden');
      return p.userId;
    } catch (error) {
      if (error instanceof OutreachError) throw error;
      throw new OutreachError('ops.crm.authority_unavailable');
    }
  };
}

export function operatorAuthorityFrom(founder: FounderAuthority): OperatorAuthority {
  return async (ctx) => {
    try {
      await founder(ctx);
      return 'operator';
    } catch (error) {
      if (error instanceof OutreachError && error.code === 'ops.crm.operator_forbidden') return 'not_operator';
      return 'unavailable';
    }
  };
}
