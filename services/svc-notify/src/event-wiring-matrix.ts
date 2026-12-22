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
    event: 'academyDiscussionPostDeleted',
    durable: 'notify-academy-discussion-post-deleted',
    subject: 'intafaced.academy.discussion_post.deleted',
    effect: 'Inbox row for the author when a moderator deleted their discussion post with a reason',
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
    event: 'rankUpdated',
    durable: 'notify-rank-updated',
    subject: 'intafaced.identity.rank.updated',
    effect: 'Inbox row when rank changes',
  },
  {
    event: 'stakeCreated',
    durable: 'notify-stake-created',
    subject: 'intafaced.token.stake.created',
    effect: 'Inbox row when a stake is locked',
  },
  {
    event: 'bankMarginCalled',
    durable: 'notify-bank-margin-called',
    subject: 'intafaced.bank.margin_call.created',
    effect: 'Critical inbox row + fan-out when a loan is called',
  },
  {
    event: 'personalRequestCreated',
    durable: 'notify-personal-request-created',
    subject: 'intafaced.bank.personal_request.created',
    effect: 'Inbox row pay.request_created for the person asked to pay',
  },
  {
    event: 'personalRequestSettled',
    durable: 'notify-personal-request-settled',
    subject: 'intafaced.bank.personal_request.settled',
    effect: 'Inbox row pay.request_paid for the person who was paid',
  },
  {
    event: 'personalTransferPosted',
    durable: 'notify-personal-transfer-posted',
    subject: 'intafaced.bank.personal_transfer.posted',
    effect: 'Inbox rows pay.transfer_received for the recipient and pay.transfer_sent for the sender of one posted personal send',
  },
  {
    event: 'payDepositCreditPosted',
    durable: 'notify-pay-deposit-credit-posted',
    subject: 'intafaced.pay.deposit_credit.posted',
    effect: 'Inbox row bank.deposit.credited for the customer whose crypto deposit the ledger credited, once per deposit',
  },
  {
    event: 'copySkipped',
    durable: 'notify-copy-skipped',
    subject: 'intafaced.trade.copy.skipped',
    effect: 'Inbox row trade.copy.skipped for the follower, the reason in words, once per follow and leader fill',
  },
  {
    event: 'recurringBuySuspended',
    durable: 'notify-recurring-buy-suspended',
    subject: 'intafaced.trade.recurring_buy.paused',
    effect: 'Inbox row trade.recurring_buy.suspended for the person, once per recurring buy and slot',
  },
  {
    event: 'copyStopped',
    durable: 'notify-copy-stopped',
    subject: 'intafaced.trade.copy.stopped',
    effect: 'Inbox row trade.copy.stopped for the follower, the reason in words, once per follow and close-only',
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
      'Inbox row agents.approval.requested for the owner of an own agent whose tool call waits for their approval, naming the action and linking to the Approvals inbox, once per request',
  },
  {
    event: 'agentRunCompleted',
    durable: 'notify-agent-run-completed',
    subject: 'intafaced.agents.run.completed',
    effect:
      'Inbox row agents.run.completed for the person whose background agent run finished, linking to the run and its result, once per run; the email, SMS or push they asked for gets its delivery row even when no vendor is set',
  },
  {
    event: 'bankScheduledReminder',
    durable: 'notify-bank-scheduled-reminder',
    subject: 'intafaced.bank.scheduled_reminder.triggered',
    effect: 'Inbox row bank.scheduled_reminder for the owner of a standing order due within their reminder lead time',
  },
  {
    event: 'bankScheduledFailed',
    durable: 'notify-bank-scheduled-failed',
    subject: 'intafaced.bank.scheduled_run.failed',
    effect: 'Inbox row bank.scheduled_failed for the owner of a standing order run the bank refused, with its reason',
  },
  {
    event: 'supportTicketResolved',
    durable: 'notify-support-ticket-resolved',
    subject: 'intafaced.support.ticket.resolved',
    effect:
      'Inbox row support.rate_request asking the owner to rate a resolved request; email where an address is confirmed, and with no email sender set its email row waits pending vendor.email',
  },
  {
    event: 'quantOrderFilled',
    durable: 'notify-quant-order-filled',
    subject: 'intafaced.quant.order.filled',
    effect:
      'Inbox row quant.fill for the owner of a paper strategy run that filled under their fill alert, once per event id; the chosen out-of-app channels each get a delivery row, refused by name when no sender is set',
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
    effect: 'One inbox row for the person per fill of their own order on their venue account, spot or perpetual, once per fill key',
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
      'One inbox row for the person when a stop or target typed with an entry could not be set or could not close, once per exit key, sent out of app',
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
