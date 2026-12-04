import { defineCopy } from '../../../shared/i18n';

// The mobile risk control room. Counts, symbols and sizes enter through parameters; nothing here is a number or a sample.
const en = {
  explain:
    'Cancel all orders reaches every market in one request and releases the funds held for those orders; positions stay open until you close them. Counts are read from your account each time you refresh.',
  title: 'Risk control',
  lead: 'Open exposure and the actions that reduce it, on one screen: cancel every open order, close positions, and see alerts, approvals and platform incidents.',
  signedOutTitle: 'Sign in to see your exposure',
  signedOutBody: 'Orders and positions belong to your account.',
  signIn: 'Sign in',
  refresh: 'Refresh',

  exposure: 'Exposure',
  ordersHeading: 'Open orders',
  ordersCount: { one: '{count} open order', other: '{count} open orders' },
  ordersCountOne: '1 open order',
  ordersAtLeast: {
    one: 'At least {count} open order. The list is cut at {limit}.',
    other: 'At least {count} open orders. The list is cut at {limit}.',
  },
  ordersNone: 'You have no open orders.',
  ordersLoading: 'Reading your open orders',
  ordersMarket: '{symbol}: {count}',
  positionsHeading: 'Open positions',
  positionsNone: 'You have no open positions.',
  positionsCount: { one: '{count} open position', other: '{count} open positions' },
  positionsCountOne: '1 open position',
  positionsUnread: 'Your positions could not be read, so their count is unknown.',
  positionsLoading: 'Reading your positions',
  positionsOff: 'Futures are switched off, so there are no positions to show or close.',
  positionsSignedOut: 'Sign in to see positions.',
  positionRow: '{symbol} · {side} · {size}',
  sideLong: 'long',
  sideShort: 'short',
  closing: 'closing',
  retry: 'Try again',

  cancelHeading: 'Cancel all orders',
  cancelLead: 'Cancels every open order in every market with one request.',
  cancelButton: 'Cancel all orders',
  cancelTitle: 'Cancel every open order?',
  cancelIntro: {
    one: 'This cancels {count} open order across all markets. Funds held for it are released. Positions are not touched.',
    other: 'This cancels {count} open orders across all markets. Funds held for them are released. Positions are not touched.',
  },
  cancelIntroOne: 'This cancels 1 open order. Funds held for it are released. Positions are not touched.',
  cancelConfirm: 'Cancel all orders',
  cancelKeep: 'Keep orders',
  cancelClose: 'Close',
  cancelDone: { one: '{count} order cancelled.', other: '{count} orders cancelled.' },
  cancelPartial: {
    one: '{count} order cancelled and {left} still open. Check the list before trying again.',
    other: '{count} orders cancelled and {left} still open. Check the list before trying again.',
  },
  cancelUncertain: 'We could not confirm the result. Nothing was sent again. The list below shows what is open now.',
  cancelWalletRejected: 'You declined in your wallet. Nothing was cancelled.',
  cancelWaiting: 'Your wallet is still asking about this request. Answer it there. Until you do, nothing is cancelled.',
  cancelWalletFailed: 'Your wallet could not sign. Nothing was cancelled. {detail}',
  cancelNoBatch:
    'This venue cancels orders one at a time, so they cannot be cancelled in one request here. Cancel them from the trading desk.',
  cancelRefused: 'The venue refused the request. Nothing was cancelled. {detail}',

  venueLead: 'Your orders and positions on your own venue account, read from the venue. INTAFACED holds none of it.',
  venueConnect:
    'Connect the wallet that owns your venue account. Until then your orders and positions are not read, so their counts are unknown.',
  venueOrdersUnread: 'Your open orders could not be read from the venue, so their count is unknown.',
  venueCloseConfirm: 'Close {count} selected',
  venueCloseApprove:
    'Your venue account hasn’t approved our builder fee of {fee} bps, which every order on it carries. Confirming signs that one-time approval first, then the closes.',
  venueCloseKeep: 'Keep positions',
  venueCloseTitle: 'Close the selected positions?',
  venueCloseIntro: 'Each position closes with a reduce-only order at the market: it never opens or hedges. Orders are not touched.',

  reduceHeading: 'Reduce risk',
  reduceLead: 'Choose positions and close them. Each closes reduce-only: it never opens or hedges.',
  reduceSelectAll: 'Select all',
  reduceSelectNone: 'Clear',
  reduceSelected: '{count} selected',
  reduceButton: 'Close selected positions',
  reduceNeedsSelection: 'Select at least one position to close.',

  alertsHeading: 'Alerts',
  alertsLead: 'Price alerts are set on a chart. What fired is in your notifications.',
  alertsOpenNotifications: 'Open notifications',
  alertsOpenChart: 'Set a price alert on a chart',

  approvalsHeading: 'Approvals',
  approvalsBlocker: 'The approvals inbox is not connected, so the count of approvals waiting for you cannot be read. It is not zero.',
  approvalsCode: 'risk.approvals_source_unset',
  approvalsButton: 'Open approvals',
  codeLabel: 'Code',

  incidentsHeading: 'Platform incidents',
  incidentsLoading: 'Reading the platform status',
  incidentsNone: 'The status feed lists no open incident.',
  incidentsFailed: 'The status feed could not be read, so incidents are unknown. This is not an all-clear.',
  incidentsFailedCode: 'risk.incident_feed_unset',
  incidentsOpen: 'Open since {since}',
  incidentsOpenPage: 'Open the status page',
} as const;
export type RiskCopyKey = keyof typeof en;
export const riskCopy = defineCopy('trade.risk', en);
