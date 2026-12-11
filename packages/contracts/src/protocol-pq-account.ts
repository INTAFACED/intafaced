import { z } from 'zod';
import { protocolTypedDataSchema } from './protocol-swap.js';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const publicKey = z.string().regex(/^0x[0-9a-f]{64}$/);
const deadline = z.string().regex(/^[1-9][0-9]{0,15}$/);

export const protocolPqAccountSchema = z.object({ address, mainKey: publicKey, backupKey: publicKey });
export type ProtocolPqAccount = z.infer<typeof protocolPqAccountSchema>;

export const protocolPqAccountStatusOutputSchema = z.object({
  available: z.boolean(),
  account: protocolPqAccountSchema.nullable(),
});

const keys = { mainKey: publicKey, backupKey: publicKey };
export const protocolPqAccountPrepareInputSchema = z.object(keys).strict();
export const protocolPqAccountPrepareOutputSchema = z.object({ typedData: protocolTypedDataSchema, deadline });

export const protocolPqAccountTurnOnInputSchema = z
  .object({ ...keys, deadline, signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/) })
  .strict();

export const protocolPqAccountOfInputSchema = z.object({ owner: address }).strict();
export const protocolPqAccountOfOutputSchema = z.object({ owner: address, account: address.nullable() });

export const protocolPqTradingKeyPrepareInputSchema = z.object({ key: address, validUntil: z.string().regex(/^[1-9][0-9]{12}$/) }).strict();
export const protocolPqTradingKeyPrepareOutputSchema = z.object({
  account: address,
  chainId: z.number().int().positive(),
  key: address,
  name: z.string().min(1).max(64),
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  deadline,
  digest: z.string().regex(/^0x[0-9a-f]{64}$/),
});
export const PQ_SIGNATURE_BYTES = 7856;
export const protocolPqTradingKeyApproveInputSchema = z
  .object({
    key: address,
    name: z.string().min(1).max(64),
    deadline,
    by: z.enum(['main', 'backup']),
    signature: z.string().regex(new RegExp(`^0x[0-9a-f]{${PQ_SIGNATURE_BYTES * 2}}$`)),
  })
  .strict();
export const protocolPqTradingKeyApproveOutputSchema = z.object({ account: address, key: address, name: z.string(), nonce: z.string() });

const chainSeconds = z.string().regex(/^(0|[1-9][0-9]{0,15})$/);

const usdc = z.string().regex(/^(0|[1-9][0-9]{0,10})(\.[0-9]{1,8})?$/);

export const protocolPqWithdrawalAddressesSchema = z.object({
  account: address,
  delaySeconds: chainSeconds,
  addresses: z.array(z.object({ address, usableAt: chainSeconds })),
  dayLimit: usdc,
  leftToday: usdc,
  evmBalance: usdc,
});
export type ProtocolPqWithdrawalAddresses = z.infer<typeof protocolPqWithdrawalAddressesSchema>;

const withdrawalAddressAction = z.enum(['add', 'cancel']);
export const protocolPqWithdrawalAddressPrepareInputSchema = z.object({ action: withdrawalAddressAction, to: address }).strict();
export const protocolPqWithdrawalAddressPrepareOutputSchema = z.object({
  account: address,
  chainId: z.number().int().positive(),
  action: withdrawalAddressAction,
  to: address,
  delaySeconds: chainSeconds,
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  deadline,
  digest: z.string().regex(/^0x[0-9a-f]{64}$/),
});
export const protocolPqWithdrawalAddressSendInputSchema = z
  .object({
    action: withdrawalAddressAction,
    to: address,
    deadline,
    by: z.enum(['main', 'backup']),
    signature: z.string().regex(new RegExp(`^0x[0-9a-f]{${PQ_SIGNATURE_BYTES * 2}}$`)),
  })
  .strict();

const withdrawFrom = z.enum(['venue', 'evm']);
export const protocolPqWithdrawPrepareInputSchema = z.object({ to: address, amount: usdc, from: withdrawFrom.default('venue') }).strict();
export const protocolPqWithdrawPrepareOutputSchema = z.object({
  account: address,
  chainId: z.number().int().positive(),
  from: withdrawFrom,
  to: address,
  amount: usdc,
  amountWei: z.string().regex(/^[1-9][0-9]{0,19}$/),
  leftToday: usdc,
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  deadline,
  digest: z.string().regex(/^0x[0-9a-f]{64}$/),
});
export const protocolPqWithdrawSendInputSchema = z
  .object({
    to: address,
    amount: usdc,
    from: withdrawFrom.default('venue'),
    deadline,
    by: z.enum(['main', 'backup']),
    signature: z.string().regex(new RegExp(`^0x[0-9a-f]{${PQ_SIGNATURE_BYTES * 2}}$`)),
  })
  .strict();
export const protocolPqWithdrawSendOutputSchema = z.object({
  account: address,
  from: withdrawFrom,
  to: address,
  amount: usdc,
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  txHash: z.string().regex(/^0x[0-9a-f]{64}$/),
  sentAt: chainSeconds,
});
export type ProtocolPqWithdrawSend = z.infer<typeof protocolPqWithdrawSendOutputSchema>;

export const protocolPqEvmMovePrepareInputSchema = z.object({ amount: usdc }).strict();
export const protocolPqEvmMovePrepareOutputSchema = z.object({
  account: address,
  chainId: z.number().int().positive(),
  amount: usdc,
  amountWei: z.string().regex(/^[1-9][0-9]{0,19}$/),
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  deadline,
  digest: z.string().regex(/^0x[0-9a-f]{64}$/),
});
export const protocolPqEvmMoveSendInputSchema = z
  .object({
    amount: usdc,
    deadline,
    by: z.enum(['main', 'backup']),
    signature: z.string().regex(new RegExp(`^0x[0-9a-f]{${PQ_SIGNATURE_BYTES * 2}}$`)),
  })
  .strict();
export const protocolPqEvmMoveSendOutputSchema = z.object({
  account: address,
  amount: usdc,
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  txHash: z.string().regex(/^0x[0-9a-f]{64}$/),
  sentAt: chainSeconds,
});
export type ProtocolPqEvmMoveSend = z.infer<typeof protocolPqEvmMoveSendOutputSchema>;

const passkey = z.enum(['main', 'backup']);
export const protocolPqPasskeyRemovePrepareInputSchema = z.object({ remove: passkey }).strict();
export const protocolPqPasskeyRemovePrepareOutputSchema = z.object({
  account: address,
  chainId: z.number().int().positive(),
  remove: passkey,
  key: publicKey,
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  deadline,
  digest: z.string().regex(/^0x[0-9a-f]{64}$/),
});
export const protocolPqPasskeyRemoveSendInputSchema = z
  .object({
    remove: passkey,
    deadline,
    by: passkey,
    signature: z.string().regex(new RegExp(`^0x[0-9a-f]{${PQ_SIGNATURE_BYTES * 2}}$`)),
  })
  .strict();
