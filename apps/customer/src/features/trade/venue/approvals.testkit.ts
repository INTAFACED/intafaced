import { USER_SIGNED_TYPES, userSignedTypedData, type UserSignedPrimaryType } from '@intafaced/venue-hyperliquid/signing';

type Over = Readonly<Record<string, string>>;
/** What the exchange's own adapter gives a wallet to sign, on its test network. `over` says what a wrong one says instead. */
function asked(primaryType: UserSignedPrimaryType, message: Over, over: Over) {
  const right = userSignedTypedData(primaryType, USER_SIGNED_TYPES[primaryType], { hyperliquidChain: 'Testnet', nonce: '1', ...message });
  return { ...right, message: { ...right.message, ...over } };
}
export const approveAgent = (agentAddress: string, over: Over = {}) =>
  asked('HyperliquidTransaction:ApproveAgent', { agentAddress, agentName: 'trading-session valid_until 1893456000000' }, over);
/** Nobody's address under the key's own name takes its permission back. */
export const endAgent = (over: Over = {}) =>
  asked('HyperliquidTransaction:ApproveAgent', { agentAddress: `0x${'0'.repeat(40)}`, agentName: 'trading-session' }, over);
export const approveFee = (builder: string, maxFeeRate: string, over: Over = {}) =>
  asked('HyperliquidTransaction:ApproveBuilderFee', { builder, maxFeeRate }, over);
