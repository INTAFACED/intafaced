import type { Context } from '@intafaced/contracts';
import { accountOperatorEntitlementSchema } from '@intafaced/contracts/account-controls';
import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { serviceCallSigner, type ServiceAuthMode } from '@intafaced/contracts/service-auth-http';
import type { ServiceSigner } from '@intafaced/contracts/service-keys';
import { MerchantControlError } from './merchant-account-controls.js';

export type FounderAuthority = (ctx: Context) => Promise<string>;
export function createFounderAuthority(options: {
  identityUrl?: string;
  serviceSecret?: string;
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  fetcher?: typeof fetch;
}): FounderAuthority {
  const sign = serviceCallSigner({
    service: 'svc-pay',
    audience: 'svc-identity',
    legacySecret: options.serviceSecret ?? '',
    s2s: options.s2s,
  });
  return async (ctx) => {
    const p = ctx.principal;
    if (ctx.service || !p || p.kid || p.sub_account || !p.mfa || p.expiresAt.getTime() <= Date.now())
      throw new MerchantControlError('operator.denied');
    const keyed = options.s2s?.mode === 'keypair';
    if (!options.identityUrl || (!keyed && !options.serviceSecret) || !ctx.forwardedPrincipal)
      throw new MerchantControlError('authority.unavailable');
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
      if (response.status === 401 || response.status === 403) throw new MerchantControlError('operator.denied');
      if (!response.ok) throw new MerchantControlError('authority.unavailable');
      const envelope: unknown = await response.json();
      const value = envelope as { result?: { data?: unknown } };
      const authority = accountOperatorEntitlementSchema.parse(value.result?.data);
      if (authority.status !== 'enabled' || authority.userId.toLowerCase() !== p.userId.toLowerCase())
        throw new MerchantControlError('operator.denied');
      return p.userId.toLowerCase();
    } catch (error) {
      if (error instanceof MerchantControlError) throw error;
      throw new MerchantControlError('authority.unavailable');
    }
  };
}
