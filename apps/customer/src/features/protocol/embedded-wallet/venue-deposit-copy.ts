import { defineCopy } from '../../../shared/i18n';

// Deposit to the venue from the person's own wallet (J-wallet-24). English source; other languages fall back to English.
// The venue's chain is named by the venue's own name for it ({network}); every term is the venue's, word for word, or
// "not published". No figure is made up: one the chain does not answer is "not known".
const en = {
  title: 'Deposit to the venue',
  testVenue: 'TEST venue and TEST chain: TEST figures, no real money.',
  intro: 'Send from your wallet to the venue’s deposit address. You sign the transfer with your passkey; INTAFACED moves nothing.',
  loading: 'Reading the venue’s deposit terms…',
  noRoute: 'The venue publishes no deposit address, so nothing can be sent from here.',
  venueDown: 'The venue’s deposit terms could not be read. Nothing was sent.',
  termChain: 'Chain',
  termAsset: 'Asset the venue takes there',
  termMinimum: 'Venue’s minimum deposit',
  termWarning: 'Venue’s warning',
  notPublished: 'not published',
  notKnown: 'not known',
  walletTitle: 'Your wallet on {network}',
  walletToken: '{asset}',
  walletGas: '{gas} (pays the network fee)',
  walletAsOf: 'As of',
  walletUnread: 'Your wallet could not be read from the chain right now.',
  pickAsset: 'Asset',
  amount: 'Amount ({asset})',
  deposit: 'Deposit',
  checking: 'Checking with the chain…',
  signing: 'Check your passkey on this device…',
  wayOther: '{asset} is not taken on {network}. The venue takes it by another route: {route}. Nothing was signed.',
  wayOtherHow: 'The venue says: {how}',
  wayNone: '{asset} is not taken on {network}. Not offered: the venue publishes no route for {asset}. Nothing was signed.',
  stopAmount: 'Type an amount of {asset}, with at most {decimals} decimals. Nothing was signed.',
  stopMinimum:
    'Refused before signing: the venue’s minimum deposit is {minimum} {asset}. A smaller deposit is not credited. Nothing was sent.',
  stopUnread: 'Your wallet’s balances could not be read from the chain, so nothing was signed.',
  stopNotEnough: 'Your wallet holds {balance} {asset}, less than this deposit. Nothing was signed.',
  stopNoGas: 'Stopped before signing: your wallet holds no {gas}, the gas token on {network} that pays this transfer’s network fee.',
  stopGasShort: 'Stopped before signing: your wallet holds {balance} {gas}, less than this transfer’s estimated network fee.',
  feeEstimate: 'Estimated network fee',
  howToAdd: 'To add it, send {gas} on {network} to your wallet address {address} from another wallet or an exchange, then deposit again.',
  noSponsor: 'No sponsored deposit is offered: INTAFACED does not pay network fees for you.',
  nothingSigned: 'Nothing was signed.',
  sentTitle: 'Sent',
  sentHash: 'Transaction',
  sentWaiting: 'Waiting for {network} to include it.',
  networkFee: 'Network fee paid',
  reverted: 'The chain did not carry out the transfer. Your {asset} stayed in your wallet.',
  confirming: 'The venue is confirming it: {confirmations} of {required}.',
  notCredited: 'The venue did not credit it: below its minimum.',
  credited: 'Credited by the venue.',
  venueFigure: 'Your {asset} at the venue',
  venueAsOf: 'As of',
  routesUnread: 'The venue’s routes for its other assets could not be read: {message}',
  creditUnread: 'The venue’s record of this deposit could not be read: {message}. Your transfer is on the chain; nothing more was sent.',
  chainRefused: 'The chain refused this transfer before it was sent. Nothing was sent.',
  sendNotKnown:
    'Your wallet provider stopped answering after your passkey, so whether this transfer was sent is not known. Check your wallet’s balance above. Pressing Deposit again sends nothing more if it already went out.',
  sendInDoubt:
    'Your earlier transfer got no answer, and it may already be on the chain. Nothing more was sent. Check your wallet’s balance and the venue’s deposits; press Deposit again only to send another.',
  nonceUnread: 'Your wallet could not be read from the chain, so nothing was signed.',
} as const;
export type VenueDepositCopyKey = keyof typeof en;
export const venueDepositCopy = defineCopy('protocol.venueDeposit', en);
