import { defineProcedure } from './procedure.js';
import {
  outsideFundsGetInputSchema,
  outsideFundsSchema,
  receivingWalletCancelPendingInputSchema,
  receivingWalletCancelledSchema,
  receivingWalletGetInputSchema,
  receivingWalletSchema,
  receivingWalletSaveInputSchema,
  receivingWalletSavedSchema,
} from './merchant-receiving-wallet.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_MERCHANT_RECEIVING_WALLET_GET = defineProcedure({
  ...base,
  name: 'pay.merchantReceivingWallet.get',
  kind: 'query',
  path: 'merchantReceivingWallet.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: receivingWalletGetInputSchema,
  output: receivingWalletSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_RECEIVING_WALLET_OUTSIDE_FUNDS = defineProcedure({
  ...base,
  name: 'pay.merchantReceivingWallet.outsideFunds',
  kind: 'query',
  path: 'merchantReceivingWallet.outsideFunds',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: outsideFundsGetInputSchema,
  output: outsideFundsSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_RECEIVING_WALLET_SAVE = defineProcedure({
  ...base,
  name: 'pay.merchantReceivingWallet.save',
  kind: 'mutation',
  path: 'merchantReceivingWallet.save',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: receivingWalletSaveInputSchema,
  output: receivingWalletSavedSchema,
  samples: [
    {
      verdict: 'accept',
      input: { requestId: '11111111-1111-4111-8111-111111111111', expectedVersion: 0, family: 'evm', extendedPublicKey: 'USDC' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_RECEIVING_WALLET_CANCEL_PENDING = defineProcedure({
  ...base,
  name: 'pay.merchantReceivingWallet.cancelPending',
  kind: 'mutation',
  path: 'merchantReceivingWallet.cancelPending',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: receivingWalletCancelPendingInputSchema,
  output: receivingWalletCancelledSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
