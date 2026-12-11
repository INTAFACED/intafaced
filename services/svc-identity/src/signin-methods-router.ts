import { z } from 'zod';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import {
  checkLinkEmailCode,
  checkLinkPassword,
  checkLinkPhone,
  checkLinkWallet,
  checkUnlink,
  linkEmailCode,
  linkPassword,
  linkPhone,
  linkWallet,
  listSigninMethods,
  parseSigninMethod,
  sendPhoneLinkCode,
  SigninMethodError,
  startWalletChallenge,
  unlinkSigninMethod,
  VENDOR_SMS,
  walletAddress,
  type PhoneConfig,
  type SigninMethods,
  type WalletConfig,
} from './auth/signin-methods.js';
import { SecurityLockError } from './auth/security-lock.js';
import { toSecurityStepUpTrpc, type SecurityStepUp } from './auth/security-step-up.js';
import { SocialError, type SocialSignin } from './social/social-signin.js';
import { userCopy } from './user-copy.js';
import { methodsOutput, clientRequestId, stepUpApprovalId } from '@intafaced/contracts/identity-call-schemas';
import { IDENTITY_SIGNIN_METHODS } from '@intafaced/contracts/identity-signin-methods-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';
import { IDENTITY_LINK_SIGNIN_METHOD } from '@intafaced/contracts/identity-link-signin-method-procedures';
import { IDENTITY_UNLINK_SIGNIN_METHOD } from '@intafaced/contracts/identity-unlink-signin-method-procedures';
import { IDENTITY_WALLET_LINK_CHALLENGE } from '@intafaced/contracts/identity-wallet-link-challenge-procedures';
import { IDENTITY_LINK_PROVIDER_START } from '@intafaced/contracts/identity-link-provider-start-procedures';

export function signinMethodTrpc(err: unknown): TRPCError | null {
  if (!(err instanceof SigninMethodError)) return null;
  const code =
    err.code === 'auth.not_found'
      ? 'NOT_FOUND'
      : err.code === 'auth.account_frozen'
        ? 'FORBIDDEN'
        : err.code === 'identity.method_taken' || err.code === 'identity.method_already_linked'
          ? 'CONFLICT'
          : err.code === 'identity.last_signin_method' || err.code === VENDOR_SMS || err.code === 'identity.method_unverified'
            ? 'PRECONDITION_FAILED'
            : err.code === 'identity.phone_code_too_soon' || err.code === 'identity.phone_code_locked'
              ? 'TOO_MANY_REQUESTS'
              : 'BAD_REQUEST';
  return new TRPCError({ code, message: userCopy(err.code), cause: err });
}

function signinMethodTrpcError(err: unknown): never {
  const mapped = signinMethodTrpc(err);
  if (mapped) throw mapped;
  if (err instanceof SecurityLockError) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: userCopy(err.code), cause: { code: err.code } });
  }
  if (err instanceof SocialError) {
    const code =
      err.code === 'identity.provider_taken'
        ? 'CONFLICT'
        : err.code === 'identity.social_flow_invalid' || err.code === 'identity.social_exchange_failed'
          ? 'BAD_REQUEST'
          : 'PRECONDITION_FAILED';
    throw new TRPCError({ code, message: `${err.message} [${err.code}]`, cause: err });
  }
  return toSecurityStepUpTrpc(err);
}

export function createSigninMethodsRouter(
  sql: Sql,
  stepUp: SecurityStepUp,
  options: { wallet: WalletConfig; social?: SocialSignin | undefined; phone?: PhoneConfig | undefined },
) {
  const requireLink = (principal: Parameters<SecurityStepUp['require']>[0], method: string, request: string, approval?: string | null) =>
    stepUp.require(principal, 'identity.step_up.link_method', { method, clientRequestId: request }, approval);
  return router({
    signinMethods: mountRecord(
      IDENTITY_SIGNIN_METHODS,
      async ({ ctx }) => {
        try {
          return await listSigninMethods(sql, ctx.principal.userId);
        } catch (err) {
          return signinMethodTrpcError(err);
        }
      },
      codedRefusal,
    ),

    walletLinkChallenge: mountRecord(
      IDENTITY_WALLET_LINK_CHALLENGE,
      async ({ ctx, input }) => {
        try {
          return await startWalletChallenge(sql, options.wallet, {
            purpose: 'link',
            address: walletAddress(input.address),
            chainId: input.chainId,
            userId: ctx.principal.userId,
            ...(input.origin ? { origin: input.origin } : {}),
          });
        } catch (err) {
          return signinMethodTrpcError(err);
        }
      },
      codedRefusal,
    ),

    linkSigninMethod: mountRecord(
      IDENTITY_LINK_SIGNIN_METHOD,
      async ({ ctx, input }): Promise<SigninMethods> => {
        try {
          const method = parseSigninMethod(input.method);
          const userId = ctx.principal.userId;
          if (method === 'sms_code') {
            if (!input.phone) throw new SigninMethodError('identity.method_invalid');
            const phoneConfig = options.phone ?? { sms: undefined };
            if (!phoneConfig.sms)
              throw new SigninMethodError(VENDOR_SMS, 'Texted codes need an outside SMS provider, which is not connected');
            if (input.code === undefined) return await sendPhoneLinkCode(sql, phoneConfig, userId, input.phone);
            await checkLinkPhone(sql, phoneConfig, userId, input.phone, input.code);
            await requireLink(ctx.principal, method, input.clientRequestId, input.stepUpApprovalId);
            return await linkPhone(sql, phoneConfig, userId, input.phone, input.code);
          }
          if (method === 'password') {
            if (input.password === undefined) throw new SigninMethodError('identity.method_invalid');
            await checkLinkPassword(sql, userId, input.password);
            await requireLink(ctx.principal, method, input.clientRequestId, input.stepUpApprovalId);
            return await linkPassword(sql, userId, input.password);
          }
          if (method === 'email_code') {
            await checkLinkEmailCode(sql, userId);
            await requireLink(ctx.principal, method, input.clientRequestId, input.stepUpApprovalId);
            return await linkEmailCode(sql, userId);
          }
          if (method.startsWith('social:') || !input.wallet) throw new SigninMethodError('identity.method_invalid');
          const address = await checkLinkWallet(sql, options.wallet, userId, input.wallet);
          if (method !== `wallet_siwe:${address}`) throw new SigninMethodError('identity.wallet_challenge_invalid');
          await requireLink(ctx.principal, method, input.clientRequestId, input.stepUpApprovalId);
          return await linkWallet(sql, options.wallet, userId, input.wallet);
        } catch (err) {
          return signinMethodTrpcError(err);
        }
      },
      codedRefusal,
    ),

    unlinkSigninMethod: mountRecord(
      IDENTITY_UNLINK_SIGNIN_METHOD,
      async ({ ctx, input }) => {
        try {
          const method = parseSigninMethod(input.method);
          await checkUnlink(sql, ctx.principal.userId, method);
          await stepUp.require(
            ctx.principal,
            'identity.step_up.unlink_method',
            { method, clientRequestId: input.clientRequestId },
            input.stepUpApprovalId,
          );
          return await unlinkSigninMethod(sql, ctx.principal.userId, method);
        } catch (err) {
          return signinMethodTrpcError(err);
        }
      },
      codedRefusal,
    ),

    linkProviderStart: mountRecord(
      IDENTITY_LINK_PROVIDER_START,
      async ({ ctx, input }) => {
        try {
          if (!options.social) {
            throw new SocialError(
              'Sign-in with another account provider needs an outside provider. It is switched off in this build.',
              'idp.social',
            );
          }
          const started = await options.social.start({ provider: input.provider, purpose: 'link', userId: ctx.principal.userId });
          return { provider: started.provider, authorizationUrl: started.authorizationUrl, expiresAt: started.expiresAt.toISOString() };
        } catch (err) {
          return signinMethodTrpcError(err);
        }
      },
      codedRefusal,
    ),

    linkProviderComplete: scopedProcedure('identity:write')
      .input(
        z
          .object({
            provider: z.string().regex(/^[a-z0-9-]{1,32}$/),
            state: z.string().min(1).max(200),
            code: z.string().min(1).max(2000),
            clientRequestId,
            stepUpApprovalId,
          })
          .strict(),
      )
      .output(methodsOutput)
      .mutation(async ({ ctx, input }): Promise<SigninMethods> => {
        try {
          if (!options.social) {
            throw new SocialError(
              'Sign-in with another account provider needs an outside provider. It is switched off in this build.',
              'idp.social',
            );
          }
          const userId = ctx.principal.userId;
          await requireLink(ctx.principal, `social:${input.provider}`, input.clientRequestId, input.stepUpApprovalId);
          const done = await options.social.complete({ provider: input.provider, purpose: 'link', state: input.state, code: input.code });
          if (done.userId !== userId) throw new SocialError('That sign-in link is not valid', 'identity.social_flow_invalid');
          await options.social.link(userId, input.provider, done.profile);
          return await listSigninMethods(sql, userId);
        } catch (err) {
          return signinMethodTrpcError(err);
        }
      }),
  });
}
