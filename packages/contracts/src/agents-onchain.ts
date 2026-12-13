import { z } from 'zod';

export const NAVIGATOR_ONCHAIN_TEST_CHAIN_ID = 84532 as const;
export const NAVIGATOR_ONCHAIN_MAINNET_CHAIN_IDS = [8453] as const;

export const NAVIGATOR_ONCHAIN_REFUSALS = [
  'agents.session_key_cap_unset',
  'agents.session_key_expiry_unset',
  'agents.session_key_selector_forbidden',
  'agents.onchain_chain_unsupported',
  'agents.onchain_binding_not_found',
  'rail.crypto',
  'audit.external',
] as const;
export type NavigatorOnchainRefusal = (typeof NAVIGATOR_ONCHAIN_REFUSALS)[number];

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const selector = z.string().regex(/^0x[0-9a-fA-F]{8}$/);
const chainId = z.number().int().positive();

export const navigatorOnchainSignerInputSchema = z.object({ chainId });
export const navigatorOnchainSignerSchema = z.object({
  signer: address,
  chainId,
  network: z.literal('testnet'),
  pools: z.array(address).max(16),
  router: address.nullable(),
});
export type NavigatorOnchainSigner = z.infer<typeof navigatorOnchainSignerSchema>;

export const navigatorOnchainBindInputSchema = z.object({
  chainId,
  account: address,
  specHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  spendLimitWei: z.string().max(80).nullable().optional(),
  validUntil: z.number().int().positive().nullable().optional(),
  targets: z.array(address).min(1).max(16),
  selectors: z.array(selector).min(1).max(32),
});
export type NavigatorOnchainBindInput = z.infer<typeof navigatorOnchainBindInputSchema>;

export const navigatorOnchainBindingSchema = z.object({
  id: z.string().uuid(),
  chainId,
  account: z.string(),
  sessionKey: z.string(),
  spendLimitWei: z.string().regex(/^\d+$/),
  validUntil: z.number().int(),
  targets: z.array(z.string()),
  selectors: z.array(z.string()),
  specHash: z.string(),
  bindKey: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  revokeRequestedAt: z.string().nullable(),
});
export type NavigatorOnchainBinding = z.infer<typeof navigatorOnchainBindingSchema>;

export const navigatorOnchainAccountInputSchema = z.object({ chainId, account: address });
export const navigatorOnchainBindingReadSchema = z.object({ binding: navigatorOnchainBindingSchema.nullable() });

export const NAVIGATOR_TRADE_WORDS = ['swap', 'buy', 'sell', 'trade', 'order'] as const;
const TRADE_RULE = new RegExp(`\\b(?:${NAVIGATOR_TRADE_WORDS.join('|')})\\b`, 'i');
const MONEY_OUT_RULE = /\bwithdraw(?:al)?\b|\b(?:send|transfer|pay)\b[^]*\b0x[0-9a-f]{40}\b/i;
const QUESTION = /\?\s*$/;
const REQUEST_AS_QUESTION = /^\s*(?:TEST:\s*)?(?:please\s+)?(?:can|could|would|will)\s+you\b/i;
const isRequest = (text: string) => !QUESTION.test(text) || REQUEST_AS_QUESTION.test(text);
export function navigatorAskIsTrade(text: string): boolean {
  return TRADE_RULE.test(text) && isRequest(text);
}
export function navigatorAskMovesMoneyOut(text: string): boolean {
  return MONEY_OUT_RULE.test(text) && isRequest(text);
}

export const NAVIGATOR_TRADE_REFUSALS = [
  'agents.navigator_money_out_forbidden',
  'agents.navigator_trade_over_cap',
  'agents.navigator_account_not_yours',
  'agents.navigator_account_unproven',
  'agents.navigator_no_live_key',
  'agents.navigator_trade_unparsed',
  'agents.navigator_trade_cap_unit',
  'agents.navigator_trade_out_of_scope',
  'agents.navigator_market_unset',
  'agents.navigator_trade_unquoted',
] as const;
export type NavigatorTradeRefusal = (typeof NAVIGATOR_TRADE_REFUSALS)[number];

export const navigatorAskInputSchema = z.object({
  sessionId: z.string().uuid(),
  requestId: z.string().min(1).max(200),
  text: z.string().trim().min(1).max(200_000),
});

export const NAVIGATOR_ORDER_STATUSES = ['sending', 'sent', 'filled', 'reverted', 'failed'] as const;
const wei = z.string().regex(/^\d+$/);
export const navigatorOrderSchema = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  orderKey: z.string(),
  placedBy: z.literal('assistant'),
  text: z.string(),
  chainId,
  account: z.string(),
  pool: z.string(),
  tokenIn: z.string(),
  tokenInSymbol: z.string(),
  tokenOut: z.string(),
  tokenOutSymbol: z.string(),
  amountInWei: wei,
  minOutWei: wei,
  status: z.enum(NAVIGATOR_ORDER_STATUSES),
  txHash: z.string().nullable(),
  createdAt: z.string(),
});
export type NavigatorOrder = z.infer<typeof navigatorOrderSchema>;

export const navigatorAskResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('order'), order: navigatorOrderSchema }),
  z.object({ kind: z.literal('none') }),
]);
export type NavigatorAskResult = z.infer<typeof navigatorAskResultSchema>;

export const navigatorOrdersInputSchema = z.object({ sessionId: z.string().uuid() });
export const navigatorOrdersSchema = z.object({ orders: z.array(navigatorOrderSchema) });

export const navigatorTradingSchema = z.object({
  key: z
    .object({
      chainId,
      account: z.string(),
      capWei: wei,
      spentWei: wei,
      leftWei: wei,
      validUntil: z.number().int(),
    })
    .nullable(),
});
export type NavigatorTrading = z.infer<typeof navigatorTradingSchema>;
