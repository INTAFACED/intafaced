import { defineCopy } from '../../../shared/i18n';

const en = {
  escrowType: 'Escrow type',
  escrowChosenAtOrder: 'Chosen when you place the order, and fixed after.',
  escrowLedger: 'Ledger escrow',
  escrowLedgerHint: 'INTAFACED’s ledger holds the seller’s coins until release.',
  escrowLedgerOff: 'Not offered: INTAFACED holds no one’s coins in this build, so a contract holds the seller’s.',
  escrowContract: 'Contract escrow',
  escrowContractHint:
    'A contract on {network} holds the seller’s coins, and INTAFACED holds none of them. Release pays your own wallet. The contract’s audit is external.',
  escrowContractRules:
    'You mark the payment sent from your own wallet, which needs a little of the network’s coin for its fee. The seller cannot take the coins back once you mark the payment sent. They go to you when the seller releases them, or back when you return them. If you two disagree, either of you can open a dispute and INTAFACED’s support decides: two support judges must sign, and they can send the coins only to you or back to the seller.',
  escrowContractBuyerOnly: 'The contract escrow is chosen by the buyer of a sell ad.',
  escrowContractUnavailable: 'Not available: {reason}',
  escrowContractChecking: 'Checking the contract escrow…',
  escrowContractUnread: 'The contract escrow could not be checked: {reason}',
  escrowConnect: 'Connect your wallet: release pays this address.',
  escrowConnectButton: 'Connect {name}',
  escrowNoWallet: 'No browser wallet found. Install one to use the contract escrow.',
  escrowWallet: 'Paid to your wallet {address}',
  escrowSwitchNetwork: 'Switch network',
  supportJudge: 'Support judge',
  orderEscrow: 'Escrow',
  orderEscrowLedger: 'Ledger escrow',
  orderEscrowContract: 'Contract escrow on {network}',
  orderTestLabel: 'Contract not audited',
  network: 'Network',
  networkTestnet: '{network}',
  networkMainnet: 'Mainnet',
  mainnetOff: 'audit.external: the escrow contract has no external audit, so a mainnet deal is switched off in this build.',
  dealId: 'Contract deal',
  dealWaiting: 'Waiting for the seller to open and fund the deal',
  dealState: 'Deal on the contract',
  dealHeld: 'Held by the contract',
  dealHeldValue: '{amount} {asset}',
  dealHeldUnits: '{units} base units of the token',
  ledgerHeld: 'Held in the ledger',
  ledgerHeldNone: 'Nothing: the contract holds these coins',
  dealUnread: 'The deal could not be read from the chain: {reason}',
  stateOpen: 'Opened, not funded',
  stateLocked: 'Funded and locked',
  statePaid: 'Marked paid by the buyer; still locked',
  stateDisputed: 'In dispute: the coins stay locked until the seller releases them, the buyer returns them, or support decides',
  stateReleased: 'Released to the buyer',
  stateRefunded: 'Refunded to the seller',
  paymentDeadline: 'Mark paid before',
  payBefore:
    'Mark the payment sent before the time above. After it, until you do, the seller can take the coins back: do not send money late.',
  payTooLate:
    'The payment window has passed, so the seller can take the coins back at any moment. Do not send money now. If you already paid, mark the payment sent.',
  markPaidConnect: 'Connect your wallet {address} to mark the payment sent: the contract takes it only from that wallet.',
  markPaidFee:
    'Marking the payment sent is a transaction from your wallet. Before you pay, check it holds a little of the network’s coin for the fee.',
  markPaidStep: 'Mark deal {dealId} paid',
  fundRules:
    'The buyer has {window} to pay once you lock the coins. You can take them back only after that, and only if the buyer has not marked the payment sent. After they mark it, the coins move when you release them or the buyer returns them. If you two disagree, INTAFACED’s support decides: two support judges must sign, and they can send the coins only to the buyer or back to you.',
  fundOldTerms: 'This order was placed under earlier escrow terms and cannot be funded. Place a new order.',
  refundWaits: 'If the buyer does not mark the payment sent before the time above, you can take the coins back then.',
  fund: 'Open and fund the deal in your wallet',
  fundSteps: 'Contract escrow: open the deal',
  fundLockSteps: 'Contract escrow: lock the coins',
  fundApprove: 'Allow the escrow contract to take {amount} tokens',
  fundApproveUnits: 'Allow the escrow contract to take {units} base units of the token',
  fundOpen: 'Open the deal paying the buyer’s wallet',
  fundLock: 'Lock the coins in deal {dealId}',
  releaseEarly: 'Release now, before the buyer marks it paid',
  release: 'Release from the contract in your wallet',
  releaseStep: 'Release deal {dealId} to the buyer',
  refund: 'Refund to me from the contract',
  refundStep: 'Refund deal {dealId} to your wallet',
  dispute: 'Open a dispute on the contract',
  disputeStep: 'Dispute deal {dealId}',
  giveBack: 'Return the coins to the seller',
  giveBackStep: 'Give up the coins in deal {dealId}: send them back to the seller',
  sync: 'Read the deal again',
  sellerPaid:
    'The buyer marked the payment sent. Check your own bank account, then release from the contract, or open a dispute on it. The order cannot be cancelled now.',
  busy: 'Waiting for your wallet…',
  fact: 'Escrow contract',
  failed: 'Nothing changed: {reason}',
  openReverted: 'Opening the deal reverted on the chain. Nothing is locked; you can open it again.',
  openPending: 'Opening the deal has no receipt from the chain after a minute. Check it in your wallet, then read the order again.',
  lockReverted:
    'Locking the coins in deal {dealId} reverted on the chain. This browser keeps the deal: continue with it to check what it holds and lock it again.',
  lockPending:
    'Locking the coins in deal {dealId} has no receipt from the chain after a minute. This browser keeps the deal for this order: attach it when your wallet shows the lock confirmed.',
  attachRefused:
    'The order did not take deal {dealId}: {reason}. Your coins are still locked in that deal, and this browser keeps it for this order. Attach it again; if this order has closed, you can then take the coins back after the payment window.',
  syncFailed: 'The order could not follow the deal on the chain: {reason}. Read the deal again.',
  otherContract:
    'Deal #{dealId} of this order is on the escrow contract {address}, which this app no longer reads, so it cannot show or move the deal here. Any coins in it are still in that contract.',
  otherContractUnnamed:
    'Deal #{dealId} of this order is on an earlier escrow contract this app no longer reads, so it cannot show or move the deal here. Any coins in it are still in that contract.',
  contractChanged:
    'this order names another escrow contract or support judge than the ones this app now uses, so nothing was sent to your wallet',
  doNotPayRefunded: 'The seller took the coins back from the contract. Do not send money for this order.',
  doNotPayUnread: 'The coins in the contract could not be read. Do not send money until this order shows them locked.',
  lockNotKept:
    'Deal {dealId} is open, and nothing is locked in it. This browser cannot store the deal’s number, so the coins were not locked: allow this site to store data, then try again.',
  otherDealKept:
    'Deal {dealId} was already opened for this order in this browser. Continue with that one, so the coins are locked only once.',
  nothingLocked: 'Nothing is locked in deal {dealId}, and this order has closed.',
  continueLock: 'Continue with deal {dealId}',
  attachLock: 'Attach deal {dealId} when its lock is confirmed',
  callReverted: '{step}: reverted on the chain. Nothing changed.',
  callPending: '{step}: no receipt from the chain after a minute. Check it in your wallet, then read the deal again.',
  strandedSeller:
    'This order was cancelled after your coins were locked in deal #{dealId}. The contract still holds them: take them back after the payment window, unless the buyer marked the payment sent.',
  strandedBuyer:
    'This order was cancelled after the seller’s coins were locked in deal #{dealId}. The contract still holds them. If you did not pay, return them to the seller.',
  noDealId: 'The opened deal’s id could not be read from its transaction.',
  wrongNetwork: 'Your wallet is on another network, so nothing was sent: this deal opens only on {network}.',
  wrongWallet: 'Connect the wallet {address}, which opened this deal.',
  wrongBuyerWallet: 'Connect the wallet {address}, which this deal pays.',
} as const;

export const contractEscrowCopy = defineCopy('pay.p2p.contract-escrow', en);
