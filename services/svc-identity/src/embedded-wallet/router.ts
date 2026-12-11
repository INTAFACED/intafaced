import {
  IDENTITY_EMBEDDED_WALLET_PROVISION,
  IDENTITY_EMBEDDED_WALLET_ROUTE,
  type IdentityEmbeddedWalletRoute,
} from '@intafaced/contracts/identity-embedded-wallet-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { codedRefusal, signedInUser } from '../record-refusal.js';
import { ProviderRefusedError, ProviderUnavailableError, type EmbeddedWalletMaker } from './turnkey.js';

const refused = (code: 'FORBIDDEN' | 'PRECONDITION_FAILED' | 'SERVICE_UNAVAILABLE' | 'CONFLICT', refusal: string, message: string) =>
  new TRPCError({ code, message, cause: { code: refusal } });

/**
 * `embeddedWallet.provision` (J-wallet-22): the signed-in person's one wallet at the owner's provider, bound to their
 * passkey. Reachable only from `svc-protocol` service-to-service with the person's edge-signed principal forwarded
 * (never directly by a person, so svc-protocol's region and provider checks cannot be bypassed) and only when
 * `routeOf` is `owner`. Nothing is stored here: svc-protocol records the wallet's address and id.
 */
export function createEmbeddedWalletRouter(
  maker: EmbeddedWalletMaker | null,
  routeOf: (userId: string) => Promise<IdentityEmbeddedWalletRoute> = async () => 'owner',
) {
  return router({
    embeddedWallet: router({
      route: mountRecord(IDENTITY_EMBEDDED_WALLET_ROUTE, async ({ ctx }) => ({ at: await routeOf(ctx.principal.userId) }), codedRefusal),
      provision: mountRecord(
        IDENTITY_EMBEDDED_WALLET_PROVISION,
        async ({ ctx, input }) => {
          const ownerRef = signedInUser(ctx);
          if ((await routeOf(ownerRef)) !== 'owner')
            throw refused(
              'FORBIDDEN',
              'wallet.embedded_route_not_owner',
              'This account is routed to the TEST wallet provider, not the owner provider. Nothing was made.',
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
