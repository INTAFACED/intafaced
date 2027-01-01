export type NotifyConsumerRow = {
  readonly event: string;
  readonly durable: string;
  readonly subject: string;
  readonly effect: string;
};

export const NOTIFY_EVENT_CONSUMERS: readonly NotifyConsumerRow[] = [
  {
    event: 'fillSettled',
    durable: 'notify-fill-settled',
    subject: 'intafaced.trade.fill.settled',
    effect: 'Inbox row for the fill owner',
  },
  {
    event: 'orderUpdated',
    durable: 'notify-order-updated',
    subject: 'intafaced.trade.order.updated',
    effect: 'Inbox row on cancelled / rejected / expired only',
  },
  {
    event: 'positionUpdated',
    durable: 'notify-position-updated',
    subject: 'intafaced.trade.position.updated',
    effect: 'Critical inbox row + fan-out on liquidation only',
  },
  {
    event: 'p2pEscrowLocked',
    durable: 'notify-p2p-escrow-locked',
    subject: 'intafaced.p2p.escrow.locked',
    effect: 'Inbox rows for seller and buyer',
  },
  {
    event: 'p2pEscrowReleased',
    durable: 'notify-p2p-escrow-released',
    subject: 'intafaced.p2p.escrow.released',
    effect: 'Inbox rows when escrow releases to buyer',
  },
  {
    event: 'p2pEscrowRefunded',
    durable: 'notify-p2p-escrow-refunded',
    subject: 'intafaced.p2p.escrow.refunded',
    effect: 'Inbox rows when escrow returns to seller',
  },
  {
    event: 'p2pTradeDisputed',
    durable: 'notify-p2p-trade-disputed',
    subject: 'intafaced.p2p.trade.disputed',
    effect: 'Inbox row for the opener only (no counterparty on payload)',
  },
  {
    event: 'p2pTradeFiatSent',
    durable: 'notify-p2p-trade-fiat-sent',
    subject: 'intafaced.p2p.trade_fiat.sent',
    effect: 'Inbox row for the seller when the buyer marks paid',
  },
  {
    event: 'p2pTraderPosted',
    durable: 'notify-p2p-trader-posted',
    subject: 'intafaced.p2p.trader.posted',
    effect: 'Inbox row for each follower when a trader they follow posts a new public ad',
  },
  {
    event: 'p2pOfferPaused',
    durable: 'notify-p2p-offer-paused',
    subject: 'intafaced.p2p.offer.paused',
    effect: 'Inbox row for the maker when removing a payment method paused their ads',
  },
  {
    event: 'p2pRemarkCaseOpened',
    durable: 'notify-p2p-remark-case-opened',
    subject: 'intafaced.p2p.remark_case.opened',
    effect: 'Inbox row for the reported party when a payment-note remark is reported',
  },
  {
    event: 'kycApproved',
    durable: 'notify-kyc-approved',
    subject: 'intafaced.identity.kyc.approved',
    effect: 'Inbox row when verification tier is granted',
  },
  {
    event: 'securityFactorChanged',
    durable: 'notify-security-factor-changed',
    subject: 'intafaced.identity.security_factor.updated',
    effect: 'Inbox row when a sign-in factor is turned on, off, replaced, added or removed, or the password is changed',
  },
  {
    event: 'protocolProtectedAccountWarned',
    durable: 'notify-protected-account-warned',
    subject: 'intafaced.protocol.protected_account.triggered',
    effect: 'Inbox row, and every channel switched on, when something is under way on a protected account the person follows',
  },
  {
    event: 'rankUpdated',
    durable: 'notify-rank-updated',
    subject: 'intafaced.identity.rank.updated',
    effect: 'Inbox row when rank changes',
  },
  {
    event: 'personalTransferPosted',
    durable: 'notify-personal-transfer-posted',
    subject: 'intafaced.bank.personal_transfer.posted',
    effect: 'Inbox rows pay.transfer_received for the recipient and pay.transfer_sent for the sender of one posted personal send',
  },
  {
    event: 'billToNewPayee',
    durable: 'notify-bill-new-payee',
    subject: 'intafaced.bank.new_payee_bill.created',
    effect: 'Inbox row bank.bill.new_payee for the owner of a larger bill to somebody they never paid before, at once when it is set up',
  },
  {
    event: 'otherShopNumber',
    durable: 'notify-other-shop-number',
    subject: 'intafaced.bank.shop_number.disputed',
    effect:
      'Inbox row bank.shop.other_number for the owner of a shop whose name stands in a code that pays another number, once per number',
  },
  {
    event: 'billExpired',
    durable: 'notify-bill-expired',
    subject: 'intafaced.bank.bill.expired',
    effect: 'Inbox row bank.bill.missed, and the phone, for the owner of a bill whose time ran out before the bank took it, once per bill',
  },
  {
    event: 'moneyNotice',
    durable: 'notify-money-notice',
    subject: 'intafaced.money.notice.created',
    effect:
      'Inbox row for whoever got money in their wallet or had some come back, and for the owner when a higher limit was asked for or stopped payments go again, once per notice. No phone is told',
  },
  {
    event: 'payDepositCreditPosted',
    durable: 'notify-pay-deposit-credit-posted',
    subject: 'intafaced.pay.deposit_credit.posted',
    effect: 'Inbox row bank.deposit.credited for the customer whose crypto deposit the ledger credited, once per deposit',
  },
  {
    event: 'recurringBuySuspended',
    durable: 'notify-recurring-buy-suspended',
    subject: 'intafaced.trade.recurring_buy.paused',
    effect: 'Inbox row trade.recurring_buy.suspended for the person, once per recurring buy and slot',
  },
  {
    event: 'agentUsageAlertCrossed',
    durable: 'notify-agent-usage-alert',
    subject: 'intafaced.agents.usage_alert.crossed',
    effect:
      'Inbox row agents.usage_alert.crossed for the owner of an own agent whose monthly spend reached their alert, once per agent and month',
  },
  {
    event: 'agentAlertFired',
    durable: 'notify-agent-alert-fired',
    subject: 'intafaced.agents.alert.triggered',
    effect:
      'Inbox row agents.alert.fired for the operator who stored an agent alert rule that went above its threshold, sent out of app on every confirmed channel, once per rule and window',
  },
  {
    event: 'agentApprovalRequested',
    durable: 'notify-agent-approval-requested',
    subject: 'intafaced.agents.approval.requested',
    effect:
      'Inbox row agents.approval.requested for the owner of an own agent whose tool call waits for their approval, naming the action and linking to the agent, once per request',
  },
  {
    event: 'agentRunCompleted',
    durable: 'notify-agent-run-completed',
    subject: 'intafaced.agents.run.completed',
    effect:
      'Inbox row agents.run.completed for the person whose background agent run finished, linking to the agent, once per run; the email, SMS or push they asked for gets its delivery row even when no vendor is set',
  },
  {
    event: 'followLookCompleted',
    durable: 'notify-follow-look-completed',
    subject: 'intafaced.follow.look.completed',
    effect: 'Inbox row for the person who asked what following a trader would have left, once per look, and a push where they allowed one',
  },
  {
    event: 'supportTicketResolved',
    durable: 'notify-support-ticket-resolved',
    subject: 'intafaced.support.ticket.resolved',
    effect:
      'Inbox row support.rate_request asking the owner to rate a resolved request; email where an address is confirmed, and with no email sender set its email row waits pending vendor.email',
  },
  {
    event: 'agentActionRejected',
    durable: 'notify-agent-action-rejected',
    subject: 'intafaced.agents.action.rejected',
    effect: 'Inbox row when a guardrail refuses an agent action',
  },
  {
    event: 'agentActionCompleted',
    durable: 'notify-agent-action-completed',
    subject: 'intafaced.agents.action.completed',
    effect: 'Inbox row on completion / session_close only (not tool_call noise)',
  },
  {
    event: 'ledgerFreezeUpdated',
    durable: 'notify-ledger-freeze-updated',
    subject: 'intafaced.ledger.freeze.updated',
    effect: 'One audience-all inbox notice when the posting freeze is set or cleared (reason and actor never shown)',
  },
  {
    event: 'venueDelistingScheduled',
    durable: 'notify-venue-delisting',
    subject: 'intafaced.trade.venue_delisting.created',
    effect: 'One audience-all dated inbox notice when a venue market delisting is scheduled, once per notice key',
  },
  {
    event: 'venueRiskAlerted',
    durable: 'notify-venue-risk-alert',
    subject: 'intafaced.trade.venue_risk_alert.crossed',
    effect:
      'One inbox row for the person per margin alert, margin call or liquidation alert on a venue position, once per alert key, sent out of app',
  },
  {
    event: 'venueBalanceChanged',
    durable: 'notify-venue-deposit',
    subject: 'intafaced.trade.venue_balance.updated',
    effect: 'Inbox row trade.venue.deposit for the person when a deposit reaches their own venue account, once per balance change',
  },
  {
    event: 'venueMarginUseWarned',
    durable: 'notify-venue-margin-use',
    subject: 'intafaced.trade.venue_margin_use.crossed',
    effect:
      'One inbox row for the person per crossing of a margin-use level on a linked venue account, on by default, once per alert key, sent out of app',
  },
  {
    event: 'venueOrderFilled',
    durable: 'notify-venue-order-filled',
    subject: 'intafaced.trade.venue_order.filled',
    effect: 'One inbox row for the person per order that filled on their venue account, spot or perpetual, with all its fills so far',
  },
  {
    event: 'venueCopyClosed',
    durable: 'notify-venue-copy-closed',
    subject: 'intafaced.trade.venue_copy.closed',
    effect: 'Takes what was told of the copy of a public account out of the inbox of the person who left it',
  },
  {
    event: 'walletArrivalConfirmed',
    durable: 'notify-wallet-arrival-confirmed',
    subject: 'intafaced.trade.wallet_arrival.confirmed',
    effect: 'One inbox row for the person per token transfer into their own wallet, once per transfer key',
  },
  {
    event: 'venueProfitLockReady',
    durable: 'notify-venue-profit-lock',
    subject: 'intafaced.trade.venue_profit_lock.crossed',
    effect: 'One inbox row for the person when their weekly Profit lock reaches its target, once per offer key (one per week)',
  },
  {
    event: 'venueExitFailed',
    durable: 'notify-venue-exit-failed',
    subject: 'intafaced.trade.venue_exit.failed',
    effect:
      'One inbox row for the person when a stop or target typed with an entry could not be set or could not close, or a stop on a coin left some of it unsold, once per exit key, sent out of app',
  },
  {
    event: 'venueAutoTopUpEnded',
    durable: 'notify-venue-auto-top-up-ended',
    subject: 'intafaced.trade.venue_auto_top_up.closed',
    effect: 'One inbox row for the person when an automatic top-up they had switched on has ended, once per end key (in the app only)',
  },
  {
    event: 'strategyRunEnded',
    durable: 'notify-strategy-run-ended',
    subject: 'intafaced.trade.strategy_run.closed',
    effect: 'One inbox row for the person when a strategy of theirs stopped without them, once per run, sent out of app',
  },
  {
    event: 'venueUnwatched',
    durable: 'notify-venue-unwatched',
    subject: 'intafaced.trade.venue_unwatched.triggered',
    effect: 'Urgent notice (push) that an account with an open trade can’t be read, once until it can again',
  },
  {
    event: 'venueOrderStays',
    durable: 'notify-venue-order-stays',
    subject: 'intafaced.trade.venue_order_stays.triggered',
    effect: 'Urgent notice (push) that a waiting order still stands which a person’s own rule should have cancelled, once a day',
  },
  {
    event: 'strategyPermissionEnds',
    durable: 'notify-strategy-permission-ends',
    subject: 'intafaced.trade.strategy_permission.triggered',
    effect:
      'One inbox row for the person two weeks before a strategy of theirs may trade no more, on the last day and once it is over, sent out of app',
  },
  {
    event: 'venueUrgentNotice',
    durable: 'notify-venue-urgent-notice',
    subject: 'intafaced.trade.venue_urgent_notice.triggered',
    effect:
      'One inbox row and push-only delivery (when push is allowed) for an open trade without a protective stop or near liquidation, once per trade and danger, and again when a forced close gets nearer (5%, 2%)',
  },
  {
    event: 'coreOpsReconciliationAlertOpened',
    durable: 'notify-recon-alert-opened',
    subject: 'intafaced.core-ops.reconciliation_alert.opened',
    effect: 'One reconciliation alert feed row when an alert is opened, once per business key (no inbox row, no out-of-app send)',
  },
  {
    event: 'coreOpsReconciliationAlertUpdated',
    durable: 'notify-recon-alert-updated',
    subject: 'intafaced.core-ops.reconciliation_alert.updated',
    effect:
      'One reconciliation alert feed row when an alert is acknowledged, snoozed, unsnoozed or reopened, once per business key (no inbox row, no out-of-app send)',
  },
  {
    event: 'coreOpsReconciliationAlertResolved',
    durable: 'notify-recon-alert-resolved',
    subject: 'intafaced.core-ops.reconciliation_alert.resolved',
    effect: 'One reconciliation alert feed row when an alert is resolved, once per business key (no inbox row, no out-of-app send)',
  },
  {
    event: 'coreOpsReconciliationAlertAccepted',
    durable: 'notify-recon-alert-accepted',
    subject: 'intafaced.core-ops.reconciliation_alert.accepted',
    effect: 'One reconciliation alert feed row when an alert is accepted, once per business key (no inbox row, no out-of-app send)',
  },
] as const;

export const SKIPPED_NOTIFY_SUBJECTS: readonly { readonly event: string; readonly why: string }[] = [
  { event: 'p2pDisputeResolved', why: 'no user ids on payload' },
  { event: 'p2pTradeExpired', why: 'no user ids on payload' },
] as const;

export function notifyEventConsumerCount(): number {
  return NOTIFY_EVENT_CONSUMERS.length;
}

export function notifyEventDurableNames(): readonly string[] {
  return NOTIFY_EVENT_CONSUMERS.map((r) => r.durable);
}
