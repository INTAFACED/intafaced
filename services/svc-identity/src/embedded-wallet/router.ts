import {
  IDENTITY_EMBEDDED_WALLET_KEPT,
  IDENTITY_EMBEDDED_WALLET_PROVISION,
  IDENTITY_EMBEDDED_WALLET_RECOVERY,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_CODE,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_DONE,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_PROVE,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_START,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_STOP,
  IDENTITY_EMBEDDED_WALLET_ROUTE,
  WALLET_RECOVERY_REFUSALS,
  type IdentityEmbeddedWalletRoute,
} from '@intafaced/contracts/identity-embedded-wallet-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { codedRefusal, signedInUser } from '../record-refusal.js';
import { ProviderRefusedError, ProviderUnavailableError, type EmbeddedWalletMaker } from './turnkey.js';
import { WalletRecoveryError, type WalletWayBack } from './way-back.js';

const refused = (code: 'FORBIDDEN' | 'PRECONDITION_FAILED' | 'SERVICE_UNAVAILABLE' | 'CONFLICT', refusal: string, message: string) =>
  new TRPCError({ code, message, cause: { code: refusal } });

/** Each answers by its code; the page has the words. */
async function refusing<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof WalletRecoveryError)
      throw new TRPCError({ code: WALLET_RECOVERY_REFUSALS[err.code], message: err.code, cause: { code: err.code } });
    throw err;
  }
}

export function createEmbeddedWalletRouter(
  maker: EmbeddedWalletMaker | null,
  routeOf: (userId: string) => Promise<IdentityEmbeddedWalletRoute> = async () => 'owner',
  wayBack: WalletWayBack | null = null,
) {
  const back = (): WalletWayBack => {
    if (!wayBack) throw new WalletRecoveryError('identity.wallet_recovery_unset');
    return wayBack;
  };
  return router({
    embeddedWallet: router({
      route: mountRecord(IDENTITY_EMBEDDED_WALLET_ROUTE, async ({ ctx }) => ({ at: await routeOf(ctx.principal.userId) }), codedRefusal),
      kept: mountRecord(
        IDENTITY_EMBEDDED_WALLET_KEPT,
        async ({ ctx }) => (wayBack ? refusing(wayBack.kept(ctx.principal.userId)) : { wallet: null, offers: null }),
        codedRefusal,
      ),
      recovery: mountRecord(
        IDENTITY_EMBEDDED_WALLET_RECOVERY,
        async ({ ctx }) => ({ recovery: (await wayBack?.running(ctx.principal.userId)) ?? null }),
        codedRefusal,
      ),
      recoveryStart: mountRecord(
        IDENTITY_EMBEDDED_WALLET_RECOVERY_START,
        ({ ctx }) => refusing((async () => ({ recovery: await back().start(ctx.principal.userId) }))()),
        codedRefusal,
      ),
      recoveryStop: mountRecord(
        IDENTITY_EMBEDDED_WALLET_RECOVERY_STOP,
        async ({ ctx }) => (await wayBack?.stop(ctx.principal.userId, ctx.principal.sid)) ?? { stopped: false, opened: false },
        codedRefusal,
      ),
      recoveryCode: mountRecord(
        IDENTITY_EMBEDDED_WALLET_RECOVERY_CODE,
        ({ ctx }) => refusing((async () => back().code(ctx.principal.userId))()),
        codedRefusal,
      ),
      recoveryProve: mountRecord(
        IDENTITY_EMBEDDED_WALLET_RECOVERY_PROVE,
        ({ ctx, input }) => refusing((async () => ({ proof: await back().prove(ctx.principal.userId, input.sealed) }))()),
        codedRefusal,
      ),
      recoveryDone: mountRecord(
        IDENTITY_EMBEDDED_WALLET_RECOVERY_DONE,
        ({ ctx, input }) => refusing((async () => ({ passkeys: await back().done(ctx.principal.userId, input.credentialId) }))()),
        codedRefusal,
      ),
      provision: mountRecord(
        IDENTITY_EMBEDDED_WALLET_PROVISION,
        async ({ ctx, input }) => {
          const ownerRef = signedInUser(ctx);
          if ((await routeOf(ownerRef)) !== 'owner')
            throw refused(
              'FORBIDDEN',
              'wallet.embedded_route_not_owner',
              'This account is routed to the Passkey wallet provider, not the owner provider. Nothing was made.',
            );
          if (!maker)
            throw refused('PRECONDITION_FAILED', 'wallet.embedded_provider_unset', 'No wallet provider is set here. Nothing was made.');
          try {
            const wallet = await maker.createWallet({ ownerRef, passkey: input.passkey });
            if (wallet.ownerRef !== ownerRef)
              throw refused(
                'CONFLICT',
                'wallet.embedded_wallet_mismatch',
                'The provider returned a wallet that is not yours. Nothing was made.',
              );
            return { walletId: wallet.walletId, address: wallet.address, ownerRef };
          } catch (err) {
            if (err instanceof ProviderRefusedError)
              throw refused(
                'CONFLICT',
                'wallet.embedded_wallet_mismatch',
                'The provider would not make a wallet with this passkey. Nothing was made.',
              );
            if (err instanceof ProviderUnavailableError)
              throw refused('SERVICE_UNAVAILABLE', 'wallet.embedded_provider_down', 'The provider is not answering. Nothing was made.');
            throw err;
          }
        },
        codedRefusal,
      ),
    }),
  });
}
