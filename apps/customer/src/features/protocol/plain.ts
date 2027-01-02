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
  letGo,
  signerHere,
  signWithSessionKey,
  unheldKey,
  type SessionView,
  type TradingSessionApi,
} from './embedded-wallet/trading-session';
export { answerSessionKeyAsks, heldKey, keepKey, type HeldKey } from './embedded-wallet/session-key-channel';
export { APP_CHAIN_ID, asksOlder, runSignRequest, type SignRequest, type SignResult, type TypedDataDocument } from './wallet/eip1193';
export {
  givesMoneyAway,
  isPlayMoneyDomain,
  isForTradingKey,
  matchesOwnerActionTypedData,
  type ExpectedOwnerAction,
} from './embedded-wallet/owner-action';
export { nativeCurrency, transferCalldata } from './wallet/transfer';
export { connectWallet, type WalletConnected } from './venue-wallet/open-connection';
export { createVenueWalletApi } from './venue-wallet/venue-wallet-api';
export {
  canonicalAmount,
  createVenueAccountApi,
  depositCoin,
  doorIn,
  toTokenUnits,
  type DoorIn,
  type VenueDepositRoute,
  type VenueWithdrawalTerms,
  type WithdrawalRoute,
} from './venue-wallet/venue-account-api';
export { createProtocolApi } from './api';
export { createExplorerApi, isBehind } from './explorer/explorer-api';
export { exactUnits } from './tokens/format';
export { networkLabel } from './blockers';
export { createEmbeddedWalletApi, lateDoor } from './embedded-wallet/embedded-wallet-api';
export { walletMaker, type WalletMade } from './embedded-wallet/make-wallet';
export {
  embeddedWalletClient,
  walletSignerHere,
  type ClientFailure,
  type NodeRead,
  type TicketFor,
} from './embedded-wallet/provider-client';
