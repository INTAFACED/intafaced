/**
 * What this feature offers that draws nothing: the wallet, the wallet's connection to the exchange and the trading
 * session's key. `index.ts` also brings the old front's screens; a front with its own look imports this.
 */
export {
  bindLiveKey,
  createTradingSessionApi,
  freshKey,
  joinLiveSession,
  keyFor,
  signWithSessionKey,
  unheldKey,
  type SessionView,
  type TradingSessionApi,
} from './embedded-wallet/trading-session';
export { answerSessionKeyAsks, heldKey, keepKey, type HeldKey } from './embedded-wallet/session-key-channel';
export { APP_CHAIN_ID, runSignRequest, type SignRequest, type SignResult, type TypedDataDocument } from './wallet/eip1193';
export { isPlayMoneyDomain, matchesOwnerActionTypedData, type ExpectedOwnerAction } from './embedded-wallet/owner-action';
export { nativeCurrency, transferCalldata } from './wallet/transfer';
export { connectWallet, type WalletConnected } from './venue-wallet/open-connection';
export { createVenueWalletApi } from './venue-wallet/venue-wallet-api';
export {
  canonicalAmount,
  createVenueAccountApi,
  depositCoin,
  toTokenUnits,
  type VenueDepositRoute,
  type VenueWithdrawalTerms,
  type WithdrawalRoute,
} from './venue-wallet/venue-account-api';
export { createProtocolApi } from './api';
export { createExplorerApi } from './explorer/explorer-api';
export { exactUnits } from './tokens/format';
export { networkLabel } from './blockers';
export { createEmbeddedWalletApi } from './embedded-wallet/embedded-wallet-api';
export { walletMaker, type WalletMade } from './embedded-wallet/make-wallet';
export { embeddedWalletClient, type ClientFailure, type NodeRead } from './embedded-wallet/provider-client';
export {
  createProtectedAccountApi,
  type KeyShown,
  type ProtectedAccountApi,
  type RecoveryAsk,
} from './protected-account/protected-account-api';
export {
  canHoldMainKey,
  findMainKey,
  makeMainKey,
  withMainKey,
  type MainKeyFailure,
  type MainKeyHere,
  type MainKeyResult,
} from './protected-account/main-key';
