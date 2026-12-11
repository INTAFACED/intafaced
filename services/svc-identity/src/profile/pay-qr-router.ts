import { TRPCError } from '@intafaced/contracts/trpc';
import { IDENTITY_QR_MINE, IDENTITY_QR_RESOLVE, payQrRefusalStatus } from '@intafaced/contracts/identity-handles';
import { mountRecords, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { PayQrError, type PayQrActor, type PayQrService } from './pay-qr.js';

type Principal = { userId: string; kid?: string | null; sub_account?: string | null };

function actor(principal: Principal): PayQrActor {
  return { userId: principal.userId, apiKey: Boolean(principal.kid), subAccount: Boolean(principal.sub_account) };
}

const payQrRefusal: RefusalOf = (err) =>
  err instanceof PayQrError
    ? { code: err.code, error: new TRPCError({ code: payQrRefusalStatus(err.code), message: err.message, cause: err }) }
    : undefined;

export function createPayQrRouter(service: PayQrService) {
  return mountRecords(
    [IDENTITY_QR_MINE, IDENTITY_QR_RESOLVE] as const,
    {
      'identity.qr.mine': ({ ctx }) => service.mine(actor(ctx.principal as Principal)),
      'identity.qr.resolve': ({ ctx, input }) => service.resolve(actor(ctx.principal as Principal), input.payload),
    },
    payQrRefusal,
  );
}
