/** What the status page says about each part. Everything here answers what somebody has to know before they trust their money to it for the next hour. */
import type { PlatformPart, PlatformReason, PlatformState } from '@intafaced/contracts/platform-status';

export const PART: Readonly<Record<PlatformPart, { readonly name: string; readonly is: string }>> = {
  account: { name: 'Your account', is: 'Signing in and your settings' },
  trading: { name: 'Trading', is: 'Prices and orders' },
  moves: { name: 'Deposits and withdrawals', is: 'Money in and out of trading' },
  alerts: { name: 'Alerts', is: 'Price alerts' },
};
export const STATE: Readonly<Record<PlatformState, string>> = {
  works: 'Works',
  partly: 'Partly works',
  down: 'Doesn’t work',
  unknown: 'Not known',
};

const AWAY: Readonly<Record<PlatformPart, string>> = {
  account: 'Nobody can sign in right now.',
  trading: 'No order can be sent or closed through us right now. A stop that lies at the exchange doesn’t need us.',
  moves: 'No money can be sent through us right now. What has left already goes on without us, so don’t send it again.',
  alerts: 'No alert rings right now. Don’t rely on one.',
};
const WHY: Readonly<Record<Exclude<PlatformReason, 'away'>, Readonly<Partial<Record<PlatformPart, string>>>>> = {
  exchange_away: {
    trading: 'The exchange doesn’t answer us, so no order can be sent or closed here.',
    moves: 'The exchange doesn’t answer us, so nothing can be sent or shown as arrived. Don’t send anything again.',
    alerts: 'The exchange doesn’t answer us. Without its prices no price alert rings.',
  },
  exchange_old: {
    trading: 'Prices from the exchange are old. Check the price there before you trade.',
    moves: 'The exchange answers late, so a move may show up later than usual.',
    alerts: 'Prices from the exchange are old, so an alert may ring late.',
  },
  new_orders_stopped: { trading: 'We stopped new orders. You can still close, cancel and take money out.' },
  network_away: { moves: 'The network that deposits travel on doesn’t answer us. A deposit may not go, or may show up late.' },
  late: { alerts: 'Alerts weren’t checked for some minutes. Don’t rely on one right now.' },
  not_connected: {
    trading: 'No exchange is connected.',
    moves: 'No exchange is connected.',
    alerts: 'Alerts are switched off.',
  },
};
/** Null: it works, or nobody knows. */
export const whyOf = (part: PlatformPart, why: PlatformReason | null): string | null =>
  why === null ? null : why === 'away' ? AWAY[part] : (WHY[why][part] ?? AWAY[part]);
