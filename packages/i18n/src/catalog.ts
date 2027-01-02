export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

export type PluralMessage = { readonly [C in PluralCategory]?: string } & { readonly other: string };

export type Message = string | PluralMessage;

export const en = {
  'common.action.confirm': 'Confirm',
  'common.action.cancel': 'Cancel',
  'common.action.save': 'Save',
  'common.action.continue': 'Continue',
  'common.action.back': 'Back',
  'common.action.close': 'Close',
  'common.action.retry': 'Try again',
  'common.action.copy': 'Copy',
  'common.action.copied': 'Copied',
  'common.action.search': 'Search',
  'common.state.loading': 'Loading…',
  'common.state.empty': 'Nothing here yet',
  'common.label.amount': 'Amount',
  'common.label.total': 'Total',
  'common.label.fee': 'Fee',
  'common.label.status': 'Status',
  'common.label.date': 'Date',
  'common.results': { one: '{count} result', other: '{count} results' },

  'auth.login.title': 'Sign in',
  'auth.login.subtitle': 'Sovereign access to your account.',
  'auth.login.emailLabel': 'Email',
  'auth.login.emailPlaceholder': 'you@example.com',
  'auth.login.passwordLabel': 'Password',
  'auth.login.submit': 'Sign in',
  'auth.login.forgotPassword': 'Forgot your password?',
  'auth.login.noAccount': 'Create an account',
  'auth.register.title': 'Create your account',
  'auth.register.submit': 'Create account',
  'auth.twofa.title': 'Two-factor verification',
  'auth.twofa.prompt': 'Enter the {digits}-digit code from your authenticator app.',
  'auth.webauthn.prompt': 'Confirm with your security key.',
  'auth.logout': 'Sign out',
  'auth.too_many_attempts': 'Too many attempts. Wait before trying again, or sign in with a passkey.',
  'auth.session.expired': 'Your session has expired. Sign in again.',
  'auth.email_taken': 'An account with that email already exists.',
  'auth.handle_taken': 'That handle is already taken.',
  'auth.kyc.upgrade': 'Raise your limits',

  'trade.order.submit': 'Place order',
  'trade.order.buy': 'Buy',
  'trade.order.sell': 'Sell',
  'trade.order.typeLimit': 'Limit',
  'trade.order.typeMarket': 'Market',
  'trade.order.price': 'Price',
  'trade.order.quantity': 'Quantity',
  'trade.order.total': 'Order total',
  'trade.order.confirmTitle': 'Confirm order',
  'trade.order.confirmBody': '{side} {qty} {symbol} at {price}.',
  'trade.order.cancelled': 'Order cancelled',
  'trade.filled': 'Filled {qty} {symbol}',
  'trade.openOrders': { one: '{count} open order', other: '{count} open orders' },
  'trade.book.bids': 'Bids',
  'trade.book.asks': 'Asks',
  'trade.positions.title': 'Positions',
  'trade.positions.empty': 'No open positions',
  'trade.pair.change24h': '24h change',
  'trade.convert.title': 'Convert',
  'trade.convert.rate': '1 {from} = {rate} {to}',

  'wallet.title': 'Wallet',
  'wallet.balance.available': 'Available',
  'wallet.balance.locked': 'On hold',
  'wallet.balance.total': 'Total balance',
  'wallet.deposit': 'Deposit',
  'wallet.withdraw': 'Withdraw',
  'wallet.transfer': 'Transfer',
  'wallet.address.label': 'Deposit address',
  'wallet.address.warning': 'Send only {asset} on {network} to this address.',
  'wallet.withdraw.addressLabel': 'Destination address',
  'wallet.withdraw.allowlistOnly': 'Withdrawals go to allow-listed addresses only.',
  'wallet.withdraw.holdNotice': { one: 'Held for {count} hour', other: 'Held for {count} hours' },
  'wallet.history.title': 'Activity',
  'wallet.assets': { one: '{count} asset', other: '{count} assets' },
  'wallet.confirmations': { one: '{count} confirmation', other: '{count} confirmations' },

  'p2p.title': 'P2P',
  'p2p.offer.buy': 'Buy {asset}',
  'p2p.offer.sell': 'Sell {asset}',
  'p2p.offer.create': 'Post an offer',
  'p2p.offer.paymentMethods': 'Payment methods',
  'p2p.offer.priceLabel': 'Price per {asset}',
  'p2p.trade.escrowLocked': 'Escrow locked',
  'p2p.trade.markPaid': 'I have paid',
  'p2p.trade.releaseFunds': 'Release funds',
  'p2p.trade.dispute': 'Open a dispute',
  'p2p.trade.timeRemaining': 'Time remaining',
  'p2p.merchant.badge': 'Verified merchant',
  'p2p.merchant.trades': { one: '{count} trade', other: '{count} trades' },

  'notify.trade.fill.title': 'Order filled',
  'notify.outreach.enquiry_acknowledgement.title': 'Your INTAFACED enquiry',
  'notify.outreach.enquiry_acknowledgement.body':
    'Thanks for your interest in INTAFACED. We’ve received your contact details. The team reviews enquiries before arranging calls.',
  'notify.outreach.information_request.title': 'A question about your INTAFACED enquiry',
  'notify.outreach.information_request.body': 'The INTAFACED team has a question about your enquiry.\n\n{staffText}',
  'notify.outreach.call_invitation.title': 'A conversation about your INTAFACED enquiry',
  'notify.outreach.call_invitation.body':
    'The INTAFACED team has reviewed your enquiry and would like to arrange a conversation.\n\n{staffText}',
  'notify.outreach.follow_up.title': 'Following up on your INTAFACED enquiry',
  'notify.outreach.follow_up.body': 'The INTAFACED team is following up on your enquiry.\n\n{staffText}',
  'notify.trade.fill.body': '{side} {qty} on {marketId} at {price}.',
  'notify.quant.fill.title': 'Paper strategy fill (not a real order)',
  'notify.quant.fill.body': '{message}',
  'notify.trade.order.terminal.title': 'Order {status}',
  'notify.trade.order.terminal.body': '{side} {qty} on {marketId} is {status}.',
  'notify.trade.market_halted.title': 'Market halted',
  'notify.trade.market_halted.body': 'New submits on {marketId} are refused. Cancels remain available.',
  'notify.ledger.freeze.set.title': 'Postings paused',
  'notify.ledger.freeze.set.body':
    'New postings are paused across the platform. Existing balances are unchanged. We will post here when the pause ends.',
  'notify.ledger.freeze.cleared.title': 'Postings resumed',
  'notify.ledger.freeze.cleared.body': 'Postings are running again. The earlier pause notice stays in your history.',
  'notify.trade.position.liquidated.title': 'Position liquidated',
  'notify.trade.position.liquidated.body': 'Your {side} position on {symbol} was liquidated. Size {contracts}, entry {entryPrice}.',
  'notify.p2p.escrow.locked.title': 'Escrow locked',
  'notify.p2p.escrow.locked.body': '{amount} {asset} locked for {fiatAmount} {fiatCurrency}.',
  'notify.p2p.escrow.released.title': 'Trade completed',
  'notify.p2p.escrow.released.body': '{amount} {asset} released. Fee {fee}.',
  'notify.p2p.escrow.refunded.title': 'Escrow refunded',
  'notify.p2p.escrow.refunded.body': '{amount} {asset} returned to the seller ({reason}).',
  'notify.p2p.trade.disputed.title': 'Trade disputed',
  'notify.p2p.trade.disputed.body': 'Dispute opened on trade {tradeId}. Reason: {reason}.',
  'notify.p2p.trade.fiat_sent.title': 'The buyer marked the order paid',
  'notify.p2p.trade.fiat_sent.body': 'Check that the payment for trade {tradeId} arrived in your account before you release.',
  'notify.p2p.offer.paused.title': { one: 'Ad paused: payment method removed', other: 'Ads paused: payment method removed' },
  'notify.p2p.offer.paused.body': {
    one: 'You removed the last payment method for {count} of your ads, so it is paused.',
    other: 'You removed the last payment method for {count} of your ads, so they are paused.',
  },
  // Nothing sends this any more. Messages people already have still carry these two keys.
  'notify.academy.discussion_post.deleted.title': {
    one: 'A moderator deleted your post',
    other: 'A moderator deleted your posts',
  },
  'notify.academy.discussion_post.deleted.body': {
    one: 'A moderator deleted {count} of your posts in the {course} discussion. The reason given: {reason}',
    other: 'A moderator deleted {count} of your posts in the {course} discussion. The reason given: {reason}',
  },
  'notify.p2p.trader.posted.title': 'A trader you follow posted an ad',
  'notify.p2p.trader.posted.body': 'A trader you follow posted a new {asset} ad in {fiatCurrency}. Open their ads to see it.',
  'notify.p2p.remark_case.opened.title': 'A payment-note remark was reported',
  'notify.p2p.remark_case.opened.body':
    'The other person on this order reported a remark in a payment note. A case is open for staff to decide.',
  'notify.identity.kyc.approved.title': 'Verification approved',
  'notify.identity.kyc.approved.body': 'You are verified at the {tier} tier.',
  'notify.identity.security.totp_added.title': 'Authenticator app turned on',
  'notify.identity.security.totp_removed.title': 'Authenticator app turned off',
  'notify.identity.security.totp_replaced.title': 'Authenticator app replaced',
  'notify.identity.security.recovery_codes_renewed.title': 'New recovery codes made',
  'notify.identity.security.passkey_added.title': 'Passkey added',
  'notify.identity.security.passkey_removed.title': 'Passkey removed',
  'notify.identity.security.signin_method_added.title': 'Sign-in method added',
  'notify.identity.security.signin_method_removed.title': 'Sign-in method removed',
  'notify.identity.security.passkey_step_on.title': 'Passkey asked for at sign-in',
  'notify.identity.security.passkey_step_off.title': 'Passkey no longer asked for at sign-in',
  'notify.identity.security.password_changed.title': 'Password changed',
  'notify.identity.security.password_changed.body':
    'The password of your account was changed. If this was not you, reset it now, open Security, sign out everywhere and contact Support.',
  'notify.identity.security.new_device.title': 'New device sign-in',
  'notify.identity.security.new_device.body':
    'A new device was approved and signed in to your account. If this was not you, open Security, remove the device, sign out everywhere and contact Support.',
  'notify.identity.security.api_key_revoked.title': 'API key revoked',
  'notify.identity.security.api_key_revoked.body':
    'One of your API keys was revoked because a copy of it was reported found where it should not be. Programs using it are now refused. Make a new key in Security and keep it out of code you share.',
  'notify.identity.security.wallet_recovery_started.title': 'Wallet recovery started',
  'notify.identity.security.wallet_recovery_started.body':
    'A new passkey was requested for your wallet from your account. If this was not you, open your wallet now and press Stop it, then sign out everywhere.',
  'notify.identity.security.wallet_recovery_stopped.title': 'Wallet recovery stopped',
  'notify.identity.security.wallet_recovery_stopped.body': 'No new passkey will be added to your wallet. It opens as before.',
  'notify.identity.security.wallet_recovery_done.title': 'Wallet recovery code used',
  'notify.identity.security.wallet_recovery_done.body':
    'A new passkey can now open your wallet and remove the earlier ones. If this was not you, move your funds to another wallet while yours still opens, and freeze your account.',
  'notify.identity.security.factor_changed.body':
    'A way to sign in to your account changed. If this was not you, open Security, sign out everywhere and contact Support.',
  'notify.identity.rank.updated.title': 'Rank updated',
  'notify.identity.rank.updated.body': 'You moved from rank {previousRank} to rank {rank}.',
  'notify.token.stake.created.title': 'Stake locked',
  'notify.token.stake.created.body': '{amount} staked on the {tier} tier.',
  'notify.agents.action.rejected.title': 'Agent action refused',
  'notify.agents.action.rejected.body': 'A guardrail blocked {tool} ({refusalCode}).',
  'notify.agents.action.completed.title': 'Agent action finished',
  'notify.agents.action.completed.body': 'Your agent finished ({kind}).',
  'notify.agents.usage_alert.crossed.title': 'Agent spend passed your alert',
  'notify.agents.usage_alert.crossed.body':
    'Your agent has spent {amount} {asset} in {month}, reaching the alert you set at {alertAt} {asset}. Open the agent to see its limits.',
  'notify.agents.alert.fired.title': 'Agent alert: {rule}',
  'notify.agents.alert.fired.body': '{measure} was {value} from {from} to {to}, above the rule’s threshold of {threshold}.',
  'notify.trade.risk.margin.title': 'Margin alert: {symbol}',
  'notify.trade.risk.margin.body':
    'The margin on your {symbol} position, with its unrealised result, fell to {margin} {asset}, at or below your level of {level} {asset}.',
  'notify.trade.risk.margin_call.title': 'Margin call: {symbol}',
  'notify.trade.risk.margin_call.body':
    'Your {symbol} margin ratio reached {ratio}%, at or above your level of {level}%. Add {asked} {asset} of margin to bring it back to {level}%.',
  'notify.trade.risk.liquidation.title': 'Liquidation alert: {symbol}',
  'notify.trade.risk.liquidation.body':
    'Your {symbol} margin ratio reached {ratio}%: at {level}% the venue liquidates the position. Add {asked} {asset} of margin to bring it back to {level}%.',
  'notify.trade.margin_use.title': 'Margin use at {use}%',
  'notify.trade.margin_use.title_test': 'Margin use at {use}%',
  'notify.trade.margin_use.body':
    'Your venue account uses {used} {asset} of margin on {value} {asset}: {use}%, at or past {level}%. The closer it gets to 100%, the nearer your positions are to liquidation. Add margin or reduce a position.',
  'notify.trade.venue_fill.title': 'Order filled, {symbol}',
  'notify.trade.venue_fill.title_test': 'Order filled, {symbol}',
  'notify.trade.venue_fill.body_closed':
    '{side} {qty} on {marketId} at {price}. This close: PnL before fees {result} {asset}, fees {fee} {asset}. The position is closed.',
  'notify.trade.venue_fill.body_open':
    '{side} {qty} on {marketId} at {price}. This close: PnL before fees {result} {asset}, fees {fee} {asset}. {stillOpen} is still open.',
  'notify.trade.spread_fill.title': 'Your spread order started, {symbol}',
  'notify.trade.spread_fill.title_done': 'Your spread order is done, {symbol}',
  'notify.trade.spread_fill.body': '{side} {qty} of {ofTotal} on {marketId} at {price}.',
  'notify.trade.venue_exit.stop_loss.title': 'Your stop loss filled, {symbol}',
  'notify.trade.venue_exit.stop_loss.title_test': 'Your stop loss filled, {symbol}',
  'notify.trade.venue_exit.stop_loss.title_long': 'Your stop loss filled, {symbol}',
  'notify.trade.venue_exit.stop_loss.title_long_test': 'Your stop loss filled, {symbol}',
  'notify.trade.venue_exit.stop_loss.title_short': 'Your stop loss filled, {symbol}',
  'notify.trade.venue_exit.stop_loss.title_short_test': 'Your stop loss filled, {symbol}',
  'notify.trade.venue_exit.take_profit.title': 'Your take profit filled, {symbol}',
  'notify.trade.venue_exit.take_profit.title_test': 'Your take profit filled, {symbol}',
  'notify.trade.venue_exit.liquidation.title': 'The venue liquidated your position, {symbol}',
  'notify.trade.venue_exit.liquidation.title_test': 'The venue liquidated your position, {symbol}',
  'notify.wallet.received.title': 'Money received',
  'notify.wallet.received.title_test': 'Money received',
  'notify.wallet.received.body': '{amount} {asset} to your wallet.',
  'notify.protocol.protected_account.payment_asked.title': 'Withdrawal above an account’s limit requested',
  'notify.protocol.protected_account.payment_asked.body':
    'Protected account {account}. The withdrawal can go out from {from}. Not the owner? Stop it with the main key before then. If someone else has that key, friends must claim the account before then. That blocks all withdrawals.',
  'notify.protocol.protected_account.leave_asked.title': 'Withdrawal of everything requested',
  'notify.protocol.protected_account.leave_asked.body':
    'Protected account {account}. Everything in it can go to another address, without protection, from {from}. Not the owner? Stop it with the main key before then. If someone else has that key, friends must claim the account before then. That blocks all withdrawals.',
  'notify.protocol.protected_account.change_asked.title': 'Change to a protected account requested',
  'notify.protocol.protected_account.change_asked.body':
    'Protected account {account}. Its limits, friends, heir or main key can change from {from}. Not the owner? Stop it with the main key before then. If someone else has that key, friends must claim the account before then. That blocks all changes.',
  'notify.protocol.protected_account.friend_agreed.title': 'A friend agreed to a request on a protected account',
  'notify.protocol.protected_account.friend_agreed.body':
    'Protected account {account}. Its main key requested something, and one of the friends agreed to it, so it can be done sooner: from {from}. Not the owner? Stop it with the main key before then. If someone else has that key, friends must claim the account before then. That blocks everything.',
  'notify.protocol.protected_account.daily_changed.title': 'Everyday wallet of a protected account changed',
  'notify.protocol.protected_account.daily_changed.body':
    'Protected account {account}. Its everyday wallet was replaced or removed. An everyday wallet can pay within the account’s limits. Not the owner? The main key can remove the wallet and lower the limits, effective immediately.',
  'notify.protocol.protected_account.allowance_given.title': 'Allowance given from a protected account',
  'notify.protocol.protected_account.allowance_given.body':
    'Protected account {account}. A person or an app can take money up to a limit, until an end date. It counts toward the account’s daily limit. Not the owner? The main key can end it at once: open the account and press “Stop everything”.',
  'notify.protocol.protected_account.all_stopped.title': 'Everything stopped in a protected account',
  'notify.protocol.protected_account.all_stopped.body':
    'Protected account {account}. The everyday wallet, all allowances and all pending requests are off. Only the main key can pay or allow someone again. Not the owner? Someone else has one of its keys: friends can claim the account for a new main key.',
  'notify.protocol.protected_account.owner_named.title': 'New main key requested for a protected account',
  'notify.protocol.protected_account.owner_named.body':
    'Protected account {account}. The new key can take over from {from}. If this is a mistake or a theft, stop it with the current main key before then.',
  'notify.protocol.protected_account.owner_overruled.title': 'Recovery of a protected account started by friends',
  'notify.protocol.protected_account.owner_overruled.body':
    'Protected account {account}. Friends named a new main key, which can take over from {from}. No withdrawals until then. The current main key can’t stop this alone. If this is wrong, it needs friends to sign with it before then: open the account to see how many.',
  'notify.protocol.protected_account.claim_stopped.title': 'Recovery of a protected account stopped',
  'notify.protocol.protected_account.claim_stopped.body':
    'Protected account {account}. Its main key stopped the friends. No withdrawals until {from}. If the main key is stolen, more friends must sign for the new key before then to overrule it. Otherwise no action is needed.',
  'notify.protocol.protected_account.owner_changed.title': 'Main key of a protected account changed',
  'notify.protocol.protected_account.owner_changed.body':
    'Protected account {account}. The old keys no longer work, and earlier requests are cancelled. If friends or an heir took over, its limits, friends, heir and everyday wallet are cleared and have to be set again.',
  'notify.protocol.protected_account.heir_waits.title': 'Heir requested a protected account',
  'notify.protocol.protected_account.heir_waits.body':
    'Protected account {account}. Its owner hasn’t used it for a long time, and the heir requested it. They can take over from {from}. Any use of the main key before then stops this. The app shows whether the everyday wallet can too.',
  'notify.protocol.protected_account.silence.title': 'Protected account unused for a long time',
  'notify.protocol.protected_account.silence.body':
    'Protected account {account}. Its heir can request it from {from}. Any use of the main key restarts the wait. The app shows whether the everyday wallet can too.',
  'notify.protocol.protected_account.unfollowed.title': 'Warnings about a protected account are off',
  'notify.protocol.protected_account.unfollowed.body':
    'Protected account {account}. If you didn’t turn them off, someone else is in your INTAFACED account: change your password and turn the warnings on again.',
  'notify.protocol.protected_account.left_out.title': 'A protected account no longer names you',
  'notify.protocol.protected_account.left_out.body':
    'Protected account {address} names none of your known keys or wallets, so its warnings are off. Not your account? No action is needed. If it is yours, open “Protect your money” on the device with its main key and press “My main key is on this device”. Without that key, enter this address under “I lost my main key”.',
  'notify.protocol.protected_account.own_account.title': 'Protected account added as yours',
  'notify.protocol.protected_account.own_account.body':
    'Protected account {account}. You confirmed its main key as yours. From {from}, transfers to it no longer count toward your limit. If this wasn’t you, someone else is in your INTAFACED account: change your password, open “Protect your money” and remove this account from your list. That ends it at once.',
  // On a phone, to the owner alone. Anybody can read a locked screen, so these name no address, no amount and nobody.
  'notify.protocol.protected_account.payment_asked.phone.title': 'Withdrawal above your limit requested',
  'notify.protocol.protected_account.payment_asked.phone.body':
    'It can leave your protected money from {from}. If this was not you, open INTAFACED and stop it before then.',
  'notify.protocol.protected_account.leave_asked.phone.title': 'Withdrawal of everything requested',
  'notify.protocol.protected_account.leave_asked.phone.body':
    'All of your protected money can leave from {from}. If this was not you, open INTAFACED and stop it before then.',
  'notify.protocol.protected_account.change_asked.phone.title': 'Change to your protected money requested',
  'notify.protocol.protected_account.change_asked.phone.body':
    'It can take effect from {from}. If this was not you, open INTAFACED and stop it before then.',
  'notify.protocol.protected_account.friend_agreed.phone.title': 'A friend agreed to your request',
  'notify.protocol.protected_account.friend_agreed.phone.body':
    'What your main key requested can be done sooner, from {from}. If you requested nothing, open INTAFACED and stop it before then.',
  'notify.protocol.protected_account.daily_changed.phone.title': 'Everyday wallet changed',
  'notify.protocol.protected_account.daily_changed.phone.body':
    'Another wallet, or none, can pay from your protected money now. If this was not you, open INTAFACED and remove it.',
  'notify.protocol.protected_account.allowance_given.phone.title': 'Allowance given from your protected money',
  'notify.protocol.protected_account.allowance_given.phone.body':
    'Someone can take money up to a limit now. If this was not you, open INTAFACED and stop everything.',
  'notify.protocol.protected_account.all_stopped.phone.title': 'Everything stopped',
  'notify.protocol.protected_account.all_stopped.phone.body':
    'Only your main key can pay from your protected money now. If this was not you, someone else has one of your keys: open INTAFACED.',
  'notify.protocol.protected_account.owner_named.phone.title': 'New main key requested',
  'notify.protocol.protected_account.owner_named.phone.body':
    'It can take over your protected money from {from}. If this was not you, open INTAFACED and stop it before then.',
  'notify.protocol.protected_account.owner_overruled.phone.title': 'Recovery started by your friends',
  'notify.protocol.protected_account.owner_overruled.phone.body':
    'A new main key can take over your protected money from {from}. If this was not you, open INTAFACED: you and a friend can stop it together before then.',
  'notify.protocol.protected_account.claim_stopped.phone.title': 'Recovery stopped',
  'notify.protocol.protected_account.claim_stopped.phone.body':
    'Nothing leaves your protected money until {from}. If this was not you, someone else has your main key: open INTAFACED and ask more friends to sign before then.',
  'notify.protocol.protected_account.owner_changed.phone.title': 'Main key changed',
  'notify.protocol.protected_account.owner_changed.phone.body':
    'Your protected money has a new main key, and the earlier one no longer works. If this was not you, open INTAFACED and call your friends.',
  'notify.protocol.protected_account.heir_waits.phone.title': 'Your heir asked for your protected money',
  'notify.protocol.protected_account.heir_waits.phone.body':
    'They can take it over from {from}. To stop it, open INTAFACED and end the claim before then.',
  'notify.protocol.protected_account.unfollowed.phone.title': 'Warnings about your protected money are off',
  'notify.protocol.protected_account.unfollowed.phone.body':
    'If this was not you, someone else is in your account: change your password, then turn the warnings on again.',
  'notify.protocol.protected_account.own_account.phone.title': 'Protected money added to your account',
  'notify.protocol.protected_account.own_account.phone.body':
    'From {from}, what you deposit there no longer counts toward your limit. If this was not you, open INTAFACED and take it off your list.',
  'notify.trade.profit_lock.ready.title': 'Profit lock ready',
  'notify.trade.profit_lock.ready.body':
    'This week’s realised profit on your venue account is {profit} {asset}, as the venue reports it, past your target of {target} {asset}. Your {share}% share, {amount} {asset}, is ready to withdraw to your cold wallet {address}. Open it to sign, or close it and nothing moves.',
  'notify.trade.exit_open.to_close.title': 'Stop loss still closing: {symbol}',
  'notify.trade.exit_open.to_close.body':
    'Your stop loss at {price} triggered, and {amount} of your {symbol} position is not closed yet. We keep trying. Don’t place a second order. We tell you if it fails.',
  'notify.trade.exit_open.to_set.title': 'Stop loss not set yet: {symbol}',
  'notify.trade.exit_open.to_set.body':
    'The exchange hasn’t accepted your stop loss at {price} for {amount} of your {symbol} position. That part has no stop loss yet. We keep trying and tell you if it fails.',
  'notify.trade.exit_failed.stop_loss.title': 'Stop loss not working: {symbol}',
  'notify.trade.exit_failed.stop_loss.body':
    'Your stop loss at {price} failed, and it no longer covers {amount} of your {symbol} position. Open the desk to see why, then close the position or set a new stop loss.',
  'notify.trade.exit_failed.take_profit.title': 'Take profit not working: {symbol}',
  'notify.trade.exit_failed.take_profit.body':
    'Your take profit at {price} failed, and it no longer covers {amount} of your {symbol} position. Open the desk to see why, then close the position or set a new take profit.',
  'notify.trade.auto_top_up.ended.title': 'Automatic top-up has ended for {coin}',
  'notify.trade.auto_top_up.ended.body':
    'No more margin is added to your {coin} position automatically. Margin already added stays. You can still add margin yourself.',
  'notify.trade.auto_top_up.ended.body_unanswered':
    'No more margin is added to your {coin} position automatically. The exchange never confirmed the last top-up, so check the position’s margin. You can still add margin yourself.',
  'notify.trade.strategy_run.ended.title': '“{name}” has stopped trading',
  // Without an ending nobody could say what is still open, and so it stands in every message from before. `closing`: a trade of it is. `closed`: nothing is.
  'notify.trade.strategy_run.ended.body_daily_loss':
    'Its daily loss limit was reached, or its next trade could have exceeded it. Check whether it still has open positions.',
  'notify.trade.strategy_run.ended.body_daily_loss_closing':
    'Its daily loss limit was reached, or its next trade could have exceeded it. Its positions are being closed.',
  'notify.trade.strategy_run.ended.body_daily_loss_closed':
    'Its daily loss limit was reached, or its next trade could have exceeded it. It has no open positions.',
  'notify.trade.strategy_run.ended.body_total_loss':
    'Its total loss limit was reached, or its next trade could have exceeded it. Check whether it still has open positions.',
  'notify.trade.strategy_run.ended.body_total_loss_closing':
    'Its total loss limit was reached, or its next trade could have exceeded it. Its positions are being closed.',
  'notify.trade.strategy_run.ended.body_total_loss_closed':
    'Its total loss limit was reached, or its next trade could have exceeded it. It has no open positions.',
  'notify.trade.strategy_run.ended.body_person_daily_loss':
    'You reached your daily loss limit, so all automated trading stopped. Check whether it still has open positions. You can restart it when the new day begins.',
  'notify.trade.strategy_run.ended.body_person_daily_loss_closing':
    'You reached your daily loss limit, so all automated trading stopped. Its positions are being closed. You can restart it when the new day begins.',
  'notify.trade.strategy_run.ended.body_person_daily_loss_closed':
    'You reached your daily loss limit, so all automated trading stopped. It has no open positions. You can restart it when the new day begins.',
  'notify.trade.strategy_run.ended.body_unprotected':
    'Its position had no stop loss, so it has to be closed. Check whether it still has open positions.',
  'notify.trade.strategy_run.ended.body_unprotected_closing':
    'Its position had no stop loss, so it is being closed. Open it to see the result.',
  'notify.trade.strategy_run.ended.body_unprotected_closed': 'Its position had no stop loss, so it was closed. Open it to see the result.',
  'notify.trade.strategy_run.ended.body_strategy_failed':
    'It didn’t respond for several candles in a row. Check whether it still has open positions. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_strategy_failed_closing':
    'It didn’t respond for several candles in a row. Its positions are being closed. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_strategy_failed_closed':
    'It didn’t respond for several candles in a row. It has no open positions. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_day_unread':
    'Today’s result couldn’t be read for several minutes, so we couldn’t check the daily loss limit. Check whether it still has open positions. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_day_unread_closing':
    'Today’s result couldn’t be read for several minutes, so we couldn’t check the daily loss limit. Its positions are being closed. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_day_unread_closed':
    'Today’s result couldn’t be read for several minutes, so we couldn’t check the daily loss limit. It has no open positions. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_end_time':
    'It reached the end time you set. No new trades. Check whether it still has open positions.',
  'notify.trade.strategy_run.ended.body_end_time_closing':
    'It reached the end time you set. No new trades. Its positions are being closed.',
  'notify.trade.strategy_run.ended.body_end_time_closed': 'It reached the end time you set. No new trades. It has no open positions.',
  'notify.trade.strategy_run.ended.body_service_away':
    'We couldn’t run it for a day, and it won’t restart automatically. Check whether it still has open positions. We’re sorry. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_service_away_closing':
    'We couldn’t run it for a day, and it won’t restart automatically. Its positions are being closed. We’re sorry. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_service_away_closed':
    'We couldn’t run it for a day, and it won’t restart automatically. It has no open positions. We’re sorry. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_attempts_exhausted':
    'It stopped after too many restarts. Check whether it still has open positions. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_attempts_exhausted_closing':
    'It stopped after too many restarts. Its positions are being closed. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_attempts_exhausted_closed':
    'It stopped after too many restarts. It has no open positions. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_trader_over':
    'This trader can no longer be copied. Check whether it still has open positions, and its result.',
  'notify.trade.strategy_run.ended.body_trader_over_closing':
    'This trader can no longer be copied. Its positions are being closed. Open the copy to see the result.',
  'notify.trade.strategy_run.ended.body_trader_over_closed':
    'This trader can no longer be copied. It has no open positions. Open the copy to see the result.',
  'notify.trade.strategy_run.ended.body_trader_unread':
    'We couldn’t read the trader’s account for five minutes, so we didn’t know whether they had closed. Check whether it still has open positions. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_trader_unread_closing':
    'We couldn’t read the trader’s account for five minutes, so we didn’t know whether they had closed. Its positions are being closed. You can restart it at any time.',
  'notify.trade.strategy_run.ended.body_trader_unread_closed':
    'We couldn’t read the trader’s account for five minutes, so we didn’t know whether they had closed. It has no open positions. You can restart it at any time.',
  'notify.trade.strategy_run.permission.title_soon': '“{name}” needs your approval to continue',
  'notify.trade.strategy_run.permission.body_soon':
    'Its trading permission ends within two weeks. Sign once to renew it. Without it, no new trades open, and an open position keeps its stop loss.',
  'notify.trade.strategy_run.permission.title_last_day': '“{name}”: trading permission ends in a day',
  'notify.trade.strategy_run.permission.body_last_day':
    'Sign once to renew it. Without it, no new trades open, and an open position keeps its stop loss.',
  'notify.trade.strategy_run.permission.title_over': '“{name}”: trading permission expired',
  'notify.trade.strategy_run.permission.body_over':
    'It can’t open or close anything now. An open position keeps its stop loss. Sign once to renew it.',
  'notify.trade.urgent.unwatched.title': 'We can’t read your positions',
  'notify.trade.urgent.unwatched.body':
    'We couldn’t read your account for {minutes} minutes, so we can’t warn you. Stop losses held at the exchange still work.',
  'notify.trade.urgent.unwatched.title_loan': 'We can’t check your loan',
  'notify.trade.urgent.unwatched.body_loan':
    'We couldn’t read your loan or the price of its collateral for {minutes} minutes, so we can’t warn you before a liquidation.',
  'notify.trade.urgent.walk_away.opened.title': '{coin} opened without a stop loss',
  'notify.trade.urgent.walk_away.opened.title_part': '{coin} stop loss is partial',
  'notify.trade.urgent.walk_away.opened.body': 'This changed after you walked away: a {coin} {side} is open, and no stop loss covers it.',
  'notify.trade.urgent.walk_away.opened.body_part':
    'Your {coin} {side} has grown since you walked away. Its stop loss covers {coveredShare} of it.',
  'notify.trade.urgent.walk_away.stop_gone.title': '{coin} has no stop loss anymore',
  'notify.trade.urgent.walk_away.stop_gone.title_part': '{coin} stop loss is partial',
  'notify.trade.urgent.walk_away.stop_gone.body': 'Your {coin} {side} had a stop loss when you walked away. No stop loss covers it now.',
  'notify.trade.urgent.walk_away.stop_gone.body_part':
    'Your {coin} {side} was fully covered when you walked away. Its stop loss covers {coveredShare} of it now.',
  'notify.trade.urgent.walk_away.stuck.title': '{coin} is still open after its stop loss',
  'notify.trade.urgent.walk_away.stuck.title_part': '{coin} is still open after its stop loss',
  'notify.trade.urgent.walk_away.stuck.body': 'The stop loss fired and couldn’t close your whole {coin} {side}. The rest is still open.',
  'notify.trade.urgent.walk_away.stuck.body_part':
    'A stop loss fired and couldn’t close its part of your {coin} {side}. Another still covers {coveredShare} of it.',
  'notify.trade.urgent.walk_away.larger.title': 'Your worst case is larger',
  'notify.trade.urgent.walk_away.larger.body': 'Your stops can lose ${cost} more than when you walked away. Most of it is {coin}.',
  'notify.trade.urgent.walk_away.several.title': 'Several trades aren’t fully covered',
  'notify.trade.urgent.walk_away.several.body': 'This changed after you walked away: no stop loss covers all of {coins}.',
  'notify.trade.urgent.loan.title': 'Your loan is near liquidation',
  'notify.trade.urgent.loan.title_nearer': 'Your loan is now even nearer to liquidation',
  'notify.trade.urgent.loan.body':
    '{coin} is {distancePct}% from ${price}. Below that, it can be sold to repay your loan. Repaying lowers that price.',
  'notify.trade.urgent.loan.body_coins':
    'Your collateral is {distancePct}% from liquidation. Below that, it can be sold to repay your loan. Repaying gives it more room.',
  'notify.trade.urgent.loan.body_at': 'Your collateral is at its liquidation price and can be sold now to repay your loan.',
  'notify.trade.urgent.loan_sold.title': 'Collateral sold to repay your loan',
  'notify.trade.urgent.loan_sold.body':
    'The exchange sold {amount} after the price fell too far. That took ${value} off your loan. You still owe ${left}.',
  'notify.trade.urgent.loan_sold.body_over':
    'The exchange sold {amount} after the price fell too far. That took ${value} off your loan. You owe nothing more.',
  // What was owed before and after, as the app showed both. What came off, rounded by itself, can miss their difference by a cent.
  'notify.trade.urgent.loan_sold.body_from':
    'The exchange sold {amount} after the price fell too far. Your loan went from ${before} to ${left}.',
  'notify.trade.urgent.loan_sold.body_from_over':
    'The exchange sold {amount} after the price fell too far. That took the last ${before} off your loan. You owe nothing more.',
  'notify.trade.urgent.order_stays.title': 'Your {coin} order is still open',
  'notify.trade.urgent.order_stays.body_buy':
    'Your own rule blocks new positions, but we couldn’t cancel this order: buy {amount} {coin} at {price}. It can still fill until you cancel it.',
  'notify.trade.urgent.order_stays.body_sell':
    'Your own rule blocks new positions, but we couldn’t cancel this order: sell {amount} {coin} at {price}. It can still fill until you cancel it.',
  'notify.trade.urgent.order_stays.body_buy_more':
    'Your own rule blocks new positions, but we couldn’t cancel {orders} of your orders. One of them: buy {amount} {coin} at {price}. They can still fill until you cancel them.',
  'notify.trade.urgent.order_stays.body_sell_more':
    'Your own rule blocks new positions, but we couldn’t cancel {orders} of your orders. One of them: sell {amount} {coin} at {price}. They can still fill until you cancel them.',
  'notify.trade.urgent.forced_close.title': '{coin} is near liquidation',
  'notify.trade.urgent.forced_close.title_nearer': '{coin} is now even nearer to liquidation',
  'notify.trade.urgent.forced_close.body_liquidation': '{coin} is {distancePct}% from liquidation. Getting there would cost you ${cost}.',
  'notify.trade.urgent.forced_close.body_liquidation_most': '{coin} is {distancePct}% from liquidation. That would cost you up to ${cost}.',
  'notify.trade.urgent.forced_close.body_unread': '{coin} is {distancePct}% from liquidation.',
  'notify.trade.urgent.forced_close.body_at_most': '{coin} is at its liquidation price. That would cost you up to ${cost}.',
  'notify.trade.urgent.forced_close.body_at': '{coin} is at its liquidation price.',
  'notify.trade.urgent.no_stop.title': '{coin} has no stop loss',
  'notify.trade.urgent.no_stop.title_long': '{coin} has no stop loss',
  'notify.trade.urgent.no_stop.title_short': '{coin} has no stop loss',
  'notify.trade.urgent.no_stop.body_worst_day': '{coin}’s worst day this year would close your trade, costing ${cost}.',
  'notify.trade.urgent.no_stop.body_worst_day_most': '{coin}’s worst day this year would close your trade, costing up to ${cost}.',
  'notify.trade.urgent.no_stop.body_ten_pct_long': 'A 10% fall would close your {coin} trade, costing ${cost}.',
  'notify.trade.urgent.no_stop.body_ten_pct_long_most': 'A 10% fall would close your {coin} trade, costing up to ${cost}.',
  'notify.trade.urgent.no_stop.body_ten_pct_short': 'A 10% rise would close your {coin} trade, costing ${cost}.',
  'notify.trade.urgent.no_stop.body_ten_pct_short_most': 'A 10% rise would close your {coin} trade, costing up to ${cost}.',
  'notify.trade.urgent.no_stop.body_unread':
    'Your {coin} trade has no stop loss on drops. What a bad move would cost can’t be read right now.',
  'notify.trade.urgent.no_stop.body_unread_long':
    'Your {coin} trade has no stop loss on drops. What a bad move would cost can’t be read right now.',
  'notify.trade.urgent.no_stop.body_unread_short':
    'Your {coin} trade has no stop loss if {coin} rises. What a bad move would cost can’t be read right now.',
  'notify.trade.urgent.part_stop.title': '{coin} stop loss is partial',
  'notify.trade.urgent.part_stop.title_long': '{coin} stop loss is partial',
  'notify.trade.urgent.part_stop.title_short': '{coin} stop loss is partial',
  'notify.trade.urgent.part_stop.body_worst_day':
    '{coin} stop loss only covers {coveredShare}. Its worst day this year would cost you ${cost} on the rest.',
  'notify.trade.urgent.part_stop.body_worst_day_long':
    '{coin} stop loss only covers {coveredShare}. Its worst day this year would cost you ${cost} on the rest.',
  'notify.trade.urgent.part_stop.body_worst_day_long_most':
    '{coin} stop loss only covers {coveredShare}. Its worst day this year would cost you up to ${cost} on the rest.',
  'notify.trade.urgent.part_stop.body_worst_day_short':
    '{coin} stop loss only covers {coveredShare}. Its worst day this year would cost you ${cost} on the rest.',
  'notify.trade.urgent.part_stop.body_worst_day_short_most':
    '{coin} stop loss only covers {coveredShare}. Its worst day this year would cost you up to ${cost} on the rest.',
  'notify.trade.urgent.part_stop.body_ten_pct_long':
    '{coin} stop loss only covers {coveredShare}. A 10% fall would cost you ${cost} on the rest.',
  'notify.trade.urgent.part_stop.body_ten_pct_long_most':
    '{coin} stop loss only covers {coveredShare}. A 10% fall would cost you up to ${cost} on the rest.',
  'notify.trade.urgent.part_stop.body_ten_pct_short':
    '{coin} stop loss only covers {coveredShare}. A 10% rise would cost you ${cost} on the rest.',
  'notify.trade.urgent.part_stop.body_ten_pct_short_most':
    '{coin} stop loss only covers {coveredShare}. A 10% rise would cost you up to ${cost} on the rest.',
  'notify.trade.urgent.part_stop.body_unread':
    '{coin} stop loss only covers {coveredShare}. What the rest would cost can’t be read right now.',
  'notify.trade.urgent.part_stop.body_unread_long':
    '{coin} stop loss only covers {coveredShare}. What the rest would cost can’t be read right now.',
  'notify.trade.urgent.part_stop.body_unread_short':
    '{coin} stop loss only covers {coveredShare}. What the rest would cost can’t be read right now.',
  'notify.trade.urgent.late_stop.title': '{coin} stop loss doesn’t clear liquidation',
  'notify.trade.urgent.late_stop.title_long': '{coin} stop loss doesn’t clear liquidation',
  'notify.trade.urgent.late_stop.title_short': '{coin} stop loss doesn’t clear liquidation',
  'notify.trade.urgent.late_stop.body_worst_day':
    '{coin} stop loss doesn’t clear liquidation. Its worst day this year would cost you ${cost}.',
  'notify.trade.urgent.late_stop.body_worst_day_long':
    '{coin} stop loss doesn’t clear liquidation. Its worst day this year would cost you ${cost}.',
  'notify.trade.urgent.late_stop.body_worst_day_long_most':
    '{coin} stop loss doesn’t clear liquidation. Its worst day this year would cost you up to ${cost}.',
  'notify.trade.urgent.late_stop.body_worst_day_short':
    '{coin} stop loss doesn’t clear liquidation. Its worst day this year would cost you ${cost}.',
  'notify.trade.urgent.late_stop.body_worst_day_short_most':
    '{coin} stop loss doesn’t clear liquidation. Its worst day this year would cost you up to ${cost}.',
  'notify.trade.urgent.late_stop.body_ten_pct_long': '{coin} stop loss doesn’t clear liquidation. A 10% fall would cost you ${cost}.',
  'notify.trade.urgent.late_stop.body_ten_pct_long_most':
    '{coin} stop loss doesn’t clear liquidation. A 10% fall would cost you up to ${cost}.',
  'notify.trade.urgent.late_stop.body_ten_pct_short': '{coin} stop loss doesn’t clear liquidation. A 10% rise would cost you ${cost}.',
  'notify.trade.urgent.late_stop.body_ten_pct_short_most':
    '{coin} stop loss doesn’t clear liquidation. A 10% rise would cost you up to ${cost}.',
  'notify.trade.urgent.late_stop.body_unread':
    '{coin} stop loss doesn’t clear liquidation. What a bad move would cost can’t be read right now.',
  'notify.trade.urgent.late_stop.body_unread_long':
    '{coin} stop loss doesn’t clear liquidation. What a bad move would cost can’t be read right now.',
  'notify.trade.urgent.late_stop.body_unread_short':
    '{coin} stop loss doesn’t clear liquidation. What a bad move would cost can’t be read right now.',
  'notify.agents.approval.requested.comment.title': 'Your agent wants to send a comment',
  'notify.agents.approval.requested.title': 'Your agent wants to use a tool that needs your approval',
  'notify.agents.approval.requested.body': 'It waits for your approval. Nothing runs until you approve it.',
  'notify.agents.run.completed.title': 'Your agent run finished',
  'notify.agents.run.completed.body': 'Open the agent to see what it did.',
  'notify.follow.look.answered.title': 'Your answer about a trader is ready',
  'notify.follow.look.answered.body': 'See what following them would have left you.',
  'notify.follow.look.failed.title': 'A trader couldn’t be read',
  'notify.follow.look.failed.body': 'Their past didn’t come through this time. You can ask again.',
  'notify.pay.request_created.title': 'Payment request',
  'notify.pay.request_created.body': '{payeeHandle} asked you for {amount} {assetId}.',
  'notify.pay.request_paid.title': 'Request paid',
  'notify.pay.request_paid.body': '{payerHandle} paid your request for {amount} {assetId}.',
  'notify.pay.transfer_received.title': 'Money received',
  'notify.pay.transfer_received.body': 'You received {amount} {assetId}.',
  'notify.pay.transfer_sent.title': 'Payment sent',
  'notify.pay.transfer_sent.body': 'You sent {amount} {assetId}.',
  'notify.money.got.title': 'You got ${amount}',
  'notify.money.got.body': 'It is in your wallet. Activity says who it came from.',
  'notify.money.came_back.title': '${amount} came back to you',
  'notify.money.came_back.body': 'It is in your wallet. Activity says what it was for.',
  'notify.money.card_asks.title': '${amount} waits for your yes',
  'notify.money.card_asks.body': 'Somebody wants to pay with a card you shared. Without an answer within five minutes, nothing is paid.',
  'notify.money.guard.higher_limit.title': 'Your limit for a day goes up',
  'notify.money.guard.higher_limit.body':
    'From {holdsFrom} (UTC) up to ${amount} a day can leave your wallet. If this wasn’t you, keep the old limit and freeze your account.',
  'notify.money.guard.no_limit.body':
    'From {holdsFrom} (UTC) there is no limit for a day. If this wasn’t you, keep the old limit and freeze your account.',
  'notify.money.guard.payments_on.title': 'Payments from your wallet go again',
  'notify.money.guard.payments_on.body': 'You had stopped them. If this wasn’t you, stop them again and freeze your account.',
  'notify.money.guard.paid_into_asked.title': 'Your sales go to another wallet from {holdsFrom} (UTC)',
  'notify.money.guard.paid_into_asked.body':
    'Until then your links pay the wallet you have now. If this wasn’t you, stop it and freeze your account.',
  'notify.money.guard.paid_into_counts.title': 'Your sales go to another wallet now',
  'notify.money.guard.paid_into_counts.body':
    'Links from before have stopped and say so. If this wasn’t you, pause your links and freeze your account.',
  'notify.money.guard.links_paused.title': 'Your payment links are paused',
  'notify.money.guard.links_paused.body': 'Nobody can pay you by them until you resume them. If this wasn’t you, freeze your account.',
  'notify.bank.bill_new_payee.title': 'New bill of {amount} {assetId}',
  'notify.bank.bill_new_payee.body':
    '“{name}” is set up, to a new recipient or for a larger amount. The money leaves on {leavesAt} (UTC) at the earliest. If this wasn’t you, cancel the bill and freeze your account.',
  // A name doesn't stand on a locked screen.
  'notify.bank.bill_new_payee.phone.title': 'New bill of {amount} {assetId}',
  'notify.bank.bill_new_payee.phone.body':
    'New recipient or larger amount. It leaves on {leavesAt} (UTC) at the earliest. If this wasn’t you, cancel it and freeze your account.',
  'notify.bank.shop_other_number.title': 'Look at the code at your till',
  'notify.bank.shop_other_number.body':
    'Somebody scanned a code that says “{name}” and pays a number ending in {number}. Yours ends in {yours}. If it stands at your till, take it away.',
  'notify.bank.shop_refund_asked.title': 'A cashier asks for a refund',
  'notify.bank.shop_refund_asked.body': '{cashier} asks to give {amount} of a sale back. Only you can do it. Nothing has gone back yet.',
  'notify.bank.bill_missed.title': 'A scheduled bill didn’t go out',
  'notify.bank.bill_missed.now.title': 'A bank payment didn’t go out',
  'notify.bank.bill_missed.body': 'Check the payment.',
  'notify.trade.recurring_buy_suspended.title': 'Recurring buy paused: not enough {asset}',
  'notify.trade.recurring_buy_suspended.body':
    'Your recurring buy needed {amount} {asset} and your venue account had {free} {asset} free, so nothing was bought. It resumes by itself once the funds arrive.',
  'notify.trade.venue_delisting.title': '{symbol} is being delisted',
  'notify.trade.venue_delisting.body':
    '{symbol} leaves the markets on {delistsAt} (UTC). After that, new orders on it are refused. You can still close what you hold and cancel open orders.',
  'notify.support.rate_request.title': 'How did we do?',
  'notify.support.rate_request.body': 'Your support request was resolved. Tell us how it went.',
  'notify.support.guest_verify.title': 'Confirm your support request',
  'notify.support.guest_verify.body':
    'Open this link to confirm your email address and open your support request:\n\n{link}\n\nThe link works until {expiresAt}. If you did not ask for help, you can ignore this email.',
  'notify.trade.venue.deposit.title': 'Deposit credited',
  'notify.trade.venue.deposit.body': '{amount} {asset} to your trading account.',
  'notify.bank.deposit.credited.title': 'Deposit credited',
  'notify.bank.deposit.credited.body': '{amount} {asset} is in your available balance.',

  'notify.channel.verify.title': 'Confirm this address',
  'notify.channel.verify.body': 'Your confirmation code is {code}. It expires in {minutes} minutes.',
  'notify.channel.verify.push.title': 'This is how we tell you',
  'notify.channel.verify.push.body':
    'An alert that rings, an order that fills or a trade in danger reaches you like this. If the app asks for a code: {code}.',
  'notify.channel.footer': 'You are receiving this because you confirmed this address for account alerts.',
  'notify.alert.price.crossed.title': 'Price alert',
  'notify.alert.price.crossed.body': '{marketId} crossed {direction} {targetPrice} (mark {markPrice}).',
  'notify.alert.price.fired.body': '{market} went {direction} {targetPrice}. The price was {markPrice}.',
  'notify.alert.price.crossed.named.title': '{name}',
  'notify.alert.price.crossed.message.body': '{message}',
  'notify.alert.price.fired.note.body': '{message} {market} went {direction} {targetPrice}. The price was {markPrice}.',
  'notify.alert.price.fired.bid.body': '{market} crossed {direction} {targetPrice} (best bid {markPrice}) at {firedAt}.',
  'notify.alert.price.fired.bid.note.body': '{market} crossed {direction} {targetPrice} (best bid {markPrice}) at {firedAt}. {message}',
  'notify.alert.price.fired.ask.body': '{market} crossed {direction} {targetPrice} (best ask {markPrice}) at {firedAt}.',
  'notify.alert.price.fired.ask.note.body': '{market} crossed {direction} {targetPrice} (best ask {markPrice}) at {firedAt}. {message}',
  'notify.alert.price.fired.last.body': '{market} crossed {direction} {targetPrice} (last trade {markPrice}) at {firedAt}.',
  'notify.alert.price.fired.last.note.body': '{market} crossed {direction} {targetPrice} (last trade {markPrice}) at {firedAt}. {message}',
  'notify.wait.ready.title': 'It happened: review your {planMarket} order',
  'notify.wait.gone.title': 'It happened, and your {planMarket} position is gone',
  'notify.wait.closed.ready.body':
    '{market} closed {frame} at {markPrice}, {direction} {targetPrice}. You asked: “{sentence}”. Nothing is sent until you confirm.',
  'notify.wait.closed.ready.late.body':
    '{market} closed {frame} at {markPrice}, {direction} {targetPrice}. Nobody was watching from {unwatchedFrom} to {unwatchedTo}, so this comes late and the price has moved on. You asked: “{sentence}”. Nothing is sent until you confirm.',
  'notify.wait.closed.smaller.body':
    '{market} closed {frame} at {markPrice}, {direction} {targetPrice}. You asked: “{sentence}”. Your {planMarket} position is down to {left} from {was}, so the order is sized on what is left. Nothing is sent until you confirm.',
  'notify.wait.closed.smaller.late.body':
    '{market} closed {frame} at {markPrice}, {direction} {targetPrice}. Nobody was watching from {unwatchedFrom} to {unwatchedTo}, so this comes late and the price has moved on. You asked: “{sentence}”. Your {planMarket} position is down to {left} from {was}, so the order is sized on what is left. Nothing is sent until you confirm.',
  'notify.wait.closed.gone.body':
    '{market} closed {frame} at {markPrice}, {direction} {targetPrice}. You asked: “{sentence}”. Your {planMarket} position is gone, so there is nothing to prepare.',
  'notify.wait.closed.gone.late.body':
    '{market} closed {frame} at {markPrice}, {direction} {targetPrice}. Nobody was watching from {unwatchedFrom} to {unwatchedTo}, so this comes late and the price has moved on. You asked: “{sentence}”. Your {planMarket} position is gone, so there is nothing to prepare.',
  'notify.wait.watched.ready.body':
    '{market}: {condition}. The price was {markPrice}. You asked: “{sentence}”. Nothing is sent until you confirm.',
  'notify.wait.watched.ready.late.body':
    '{market}: {condition}. The price was {markPrice}. Nobody was watching from {unwatchedFrom} to {unwatchedTo}, so this comes late and the price has moved on. You asked: “{sentence}”. Nothing is sent until you confirm.',
  'notify.wait.watched.smaller.body':
    '{market}: {condition}. The price was {markPrice}. You asked: “{sentence}”. Your {planMarket} position is down to {left} from {was}, so the order is sized on what is left. Nothing is sent until you confirm.',
  'notify.wait.watched.smaller.late.body':
    '{market}: {condition}. The price was {markPrice}. Nobody was watching from {unwatchedFrom} to {unwatchedTo}, so this comes late and the price has moved on. You asked: “{sentence}”. Your {planMarket} position is down to {left} from {was}, so the order is sized on what is left. Nothing is sent until you confirm.',
  'notify.wait.watched.gone.body':
    '{market}: {condition}. The price was {markPrice}. You asked: “{sentence}”. Your {planMarket} position is gone, so there is nothing to prepare.',
  'notify.wait.watched.gone.late.body':
    '{market}: {condition}. The price was {markPrice}. Nobody was watching from {unwatchedFrom} to {unwatchedTo}, so this comes late and the price has moved on. You asked: “{sentence}”. Your {planMarket} position is gone, so there is nothing to prepare.',
  'notify.wait.reached.ready.body':
    '{market} reached {markPrice}. You waited for {targetPrice}. You asked: “{sentence}”. Nothing is sent until you confirm.',
  'notify.wait.reached.ready.late.body':
    '{market} reached {markPrice}. You waited for {targetPrice}. Nobody was watching from {unwatchedFrom} to {unwatchedTo}, so this comes late and the price has moved on. You asked: “{sentence}”. Nothing is sent until you confirm.',
  'notify.wait.reached.smaller.body':
    '{market} reached {markPrice}. You waited for {targetPrice}. You asked: “{sentence}”. Your {planMarket} position is down to {left} from {was}, so the order is sized on what is left. Nothing is sent until you confirm.',
  'notify.wait.reached.smaller.late.body':
    '{market} reached {markPrice}. You waited for {targetPrice}. Nobody was watching from {unwatchedFrom} to {unwatchedTo}, so this comes late and the price has moved on. You asked: “{sentence}”. Your {planMarket} position is down to {left} from {was}, so the order is sized on what is left. Nothing is sent until you confirm.',
  'notify.wait.reached.gone.body':
    '{market} reached {markPrice}. You waited for {targetPrice}. You asked: “{sentence}”. Your {planMarket} position is gone, so there is nothing to prepare.',
  'notify.wait.reached.gone.late.body':
    '{market} reached {markPrice}. You waited for {targetPrice}. Nobody was watching from {unwatchedFrom} to {unwatchedTo}, so this comes late and the price has moved on. You asked: “{sentence}”. Your {planMarket} position is gone, so there is nothing to prepare.',
  'notify.wait.ended.title': 'We could not tell whether it happened',
  'notify.wait.ended.unread.body':
    'The price of {market} could not be read from {unwatchedFrom} to {unwatchedTo}, and your order stopped waiting. You asked: “{sentence}”. Nothing was sent.',
  'notify.wait.moved.title': 'An order that waited has ended',
  'notify.wait.moved.body':
    'You asked: “{sentence}”. You wrote it when we traded on another exchange, and its prices and your position there don’t count here. Nothing was sent. Type it again if you still want it.',
  'notify.alert.funding.crossed.title': 'Funding watch',
  'notify.alert.funding.crossed.body': 'Funding watch on {marketId} crossed {direction} {targetPrice} (mark {markPrice}).',
  'notify.alert.watch.crossed.title': '{market}: {condition}',
  'notify.alert.watch.crossed.closed.body': 'The {frame} candle closed with it at {reading}. The price was {markPrice}.',
  'notify.alert.watch.crossed.closed.note.body': '{message} The {frame} candle closed with it at {reading}. The price was {markPrice}.',
  'notify.alert.watch.crossed.closed.late.body':
    'The {frame} candle closed with it at {reading}, at {firedAt}. We couldn’t tell you then. The price was {markPrice}.',
  'notify.alert.watch.crossed.closed.late.note.body':
    '{message} The {frame} candle closed with it at {reading}, at {firedAt}. We couldn’t tell you then. The price was {markPrice}.',
  'notify.alert.watch.crossed.price_closed.body': 'The {frame} candle closed at {reading}. {other} was at {than}.',
  'notify.alert.watch.crossed.price_closed.note.body': '{message} The {frame} candle closed at {reading}. {other} was at {than}.',
  'notify.alert.watch.crossed.price_closed.late.body':
    'The {frame} candle closed at {reading}, at {firedAt}. We couldn’t tell you then. {other} was at {than}.',
  'notify.alert.watch.crossed.price_closed.late.note.body':
    '{message} The {frame} candle closed at {reading}, at {firedAt}. We couldn’t tell you then. {other} was at {than}.',
  'notify.alert.watch.crossed.touched.body':
    'It is at {reading} on the {frame} candle, which isn’t finished yet. The price is {markPrice}.',
  'notify.alert.watch.crossed.touched.note.body':
    '{message} It is at {reading} on the {frame} candle, which isn’t finished yet. The price is {markPrice}.',
  'notify.alert.watch.crossed.true_closed.body': 'It became true on the {frame} close. The price was {markPrice}.',
  'notify.alert.watch.crossed.true_closed.note.body': '{message} It became true on the {frame} close. The price was {markPrice}.',
  'notify.alert.watch.crossed.true_closed.late.body':
    'It became true on the {frame} close at {firedAt}. We couldn’t tell you then. The price was {markPrice}.',
  'notify.alert.watch.crossed.true_closed.late.note.body':
    '{message} It became true on the {frame} close at {firedAt}. We couldn’t tell you then. The price was {markPrice}.',
  'notify.alert.watch.crossed.true_touched.body': 'It is true on the {frame} candle, which isn’t finished yet. The price is {markPrice}.',
  'notify.alert.watch.crossed.true_touched.note.body':
    '{message} It is true on the {frame} candle, which isn’t finished yet. The price is {markPrice}.',
  'notify.alert.watch.crossed.price.body': 'The price is {reading}. {other} is at {than}.',
  'notify.alert.watch.crossed.price.note.body': '{message} The price is {reading}. {other} is at {than}.',
  'notify.alert.watch.crossed.fact.body': 'It is at {reading} now. The price is {markPrice}.',
  'notify.alert.watch.crossed.fact.note.body': '{message} It is at {reading} now. The price is {markPrice}.',
  'notify.alert.scan.matched.title': '{scan}: {markets}',
  'notify.alert.scan.matched.one.body': 'It matches now: {reading}.',
  'notify.alert.scan.matched.many.body': '{count} markets newly match: {condition}.',
  'notify.alert.liquidation_proximity.crossed.title': 'Liquidation-proximity watch',
  'notify.alert.liquidation_proximity.crossed.body':
    'Liquidation-proximity watch on {marketId} crossed {direction} {targetPrice} (mark {markPrice}).',
  'notify.alert.whale.crossed.title': 'Whale-flow watch',
  'notify.alert.whale.crossed.body': 'Whale-flow watch on {marketId} crossed {direction} {targetPrice} (flow {markPrice}).',

  'error.insufficientFunds': 'Insufficient balance.',
  'error.generic': 'Something went wrong. Try again.',
  'error.custodyLayerOff': 'INTAFACED does not hold customer money, so this money movement is not offered. Nothing was moved.',
  'error.network': 'No connection. Check your network.',
  'error.unavailable': 'This is not available right now.',
  'error.unanswered': 'No clear answer came back. It may have gone through: check that before you try again.',
  'error.notFound': 'We could not find that.',
  'error.unauthorized': 'Sign in to continue.',
  'error.forbidden': 'You do not have access to this.',
  'error.agentMoneyRefused': 'An agent key cannot send a payout or a refund. Nothing was sent.',
  'error.explorerLiveWriteRefused': 'The API explorer only reads with a live key. Use a sandbox key to send a write. Nothing was sent.',
  'error.rateLimited': 'Too many requests. Wait a moment.',
  'error.validation.required': 'This field is required.',
  'error.validation.invalidAmount': 'Enter a valid amount.',
  'error.validation.invalidAddress': 'That address is not valid for {network}.',
  'error.validation.minLength': { one: 'Use at least {count} character', other: 'Use at least {count} characters' },
  'error.order.belowMinimum': 'Minimum order size is {min} {asset}.',
  'error.withdrawal.limitReached': 'You have reached your withdrawal limit for {period}.',
  'error.kyc.required': 'Verification is required for this action.',
  'error.region.blocked': 'This is not available in your region.',

  'support.kb.account_access.title': 'Sign-in and account access',
  'support.kb.account_access.body':
    'If you cannot sign in, choose “Recover account access” on the sign-in screen. It opens the password reset page, which shows the steps: ask for a code, enter it, then choose a new password. If that page says reset is not switched on, write to support and a person will help. Support never asks for your password or recovery codes in chat.',
  'support.kb.security_basics.title': 'Security basics',
  'support.kb.security_basics.body':
    'Enable two-factor verification, review sessions, and treat unexpected withdrawal prompts as urgent. We never ask you to move funds to “verify” an account.',
  'support.kb.orders_status.title': 'Order status',
  'support.kb.orders_status.body':
    'Open, partial, and filled orders show in your order history. Support can confirm status; it cannot invent fills that the trade service did not record.',
  'support.kb.deposit_withdraw.title': 'Deposits and withdrawals',
  'support.kb.deposit_withdraw.body':
    'Deposits credit when the network confirms; withdrawals follow your account limits. Support cannot invent balances or speed up the chain.',
  'support.kb.paper_vs_live.title': 'Paper vs live trading',
  'support.kb.paper_vs_live.body':
    'Paper drills never move real funds. Live orders do. Labels must stay honest — paper progress is never withdrawable balance.',
  'support.kb.scam_tactics.title': 'How scams work',
  'support.kb.scam_tactics.body':
    'Scammers create urgency, promise returns that are too good to be true, and ask you to move funds, share a code or install software. A real message from us never asks for your password, a verification code, a recovery phrase or a transfer to “secure” your account. If a message pushes you to act within minutes, stop, leave the message, and open the product yourself. If you are unsure whether a message is genuine, write to support from inside the product.',
  'support.kb.spoofed_sms.title': 'Spoofed text messages',
  'support.kb.spoofed_sms.body':
    'A text message can show a sender name that is not real, and it can appear inside a thread of genuine messages. Do not tap links in a text that asks you to sign in, verify or unlock an account. Open the product yourself instead. We never ask for a verification code by text or phone. Anyone who asks for one is not us.',
  'support.kb.dusting.title': 'Unknown tokens and dust in your wallet',
  'support.kb.dusting.body':
    'Small unrequested token deposits can arrive at any address. Some exist to lure you to a look-alike site or to link your addresses together. Do not swap, approve or send them, and do not visit links in their names. Leave them untouched. If you are unsure about a deposit, write to support from inside the product.',
  'support.kb.email_compromise.title': 'If your email may be compromised',
  'support.kb.email_compromise.body':
    'Someone with access to your email can try to reset your sign-in. If you think your email was taken over, secure the email account first, then change your password, review your devices and sessions, and check your two-factor settings. Turn on two-factor verification that does not rely on email alone. If you see activity you did not start, write to support from a different channel.',

  'agents.session.opened': 'Sovereign Intelligence session opened for {agent}.',
  'agents.session.closed': 'Session closed. {steps} action(s) recorded.',
  'agents.action.completed': 'The Neural Engine answered for “{task}”.',
  'agents.action.executed': 'Ran {tool} inside your guardrails.',
  'agents.usage.settled': 'Metered usage for this session settled: {amount} {asset}.',
  'agents.usage.free': 'This session is on your included allowance — nothing was charged.',
  'agents.refused.tool_not_declared': 'Refused: {tool} is not in this agent’s declared toolset, so it was not run.',
  'agents.refused.task_not_allowed': 'Refused: “{task}” is not among this agent’s allowed tasks.',
  'agents.refused.tool_call_limit': 'Refused: {tool} has already been used {limit} time(s) this session, which is its limit.',
  'agents.refused.module_not_allowed': 'Refused: this agent is not permitted to act in {module}.',
  'agents.refused.step_limit': 'Refused: this session has reached its limit of {limit} action(s).',
  'agents.refused.spend_limit': 'Refused: this session has reached its spend limit of {limit} {asset}.',
  'agents.refused.spend_limit_unset': 'Refused: set a spend limit before this run. No limit was given, and none was assumed.',
  'agents.refused.price_unset': 'Refused: no rate is published for “{task}”, so it does not run. No price was assumed.',
  'agents.refused.funds_insufficient': 'Refused: your available balance is below this run’s worst case, so it did not start.',
  'agents.refused.funds_unread': 'Refused: your available balance could not be read, so this run did not start. Nothing was charged.',
  'agents.refused.spend_limit_invalid': 'Refused: that spend limit is blank or not a valid amount, so it was not saved.',
  'agents.refused.spend_cap': 'Refused: this would pass your {scope} spend limit of {limit} {asset}.',
  'agents.refused.hard_limit_reached':
    'Refused: this run’s worst case does not fit under your hard limit of {limit} {asset} for {month}. Raise the limit, or it fits again next month.',
  'agents.refused.spend_reservation_conflict': 'Refused: this reservation key is already in use for a different amount or session.',
  'agents.refused.spend_reservation_missing': 'Refused: that spend reservation does not exist.',
  'agents.refused.spend_reservation_closed': 'Refused: this reservation is already finished, so it was not changed.',
  'agents.refused.spend_hold_max_age_unset': 'Refused: a maximum age for unfinished spend holds was not set, so none were released.',
  'agents.refused.output_limit': 'Refused: the request asked for more output than this agent is allowed to produce.',
  'agents.refused.approval_required': 'Held for your approval: {tool} needs you to confirm before it runs.',
  'agents.refused.session_closed': 'Refused: this session is closed. Start a new one to continue.',
  'agents.refused.mode_unknown': 'Refused: this session has no recognised trading mode, so {tool} was not run.',
  'agents.refused.mode_forbids_write': 'Refused: {mode} sessions cannot place, amend, cancel, or withdraw — {tool} was not run.',
  'agents.refused.withdraw_scope_required': 'Refused: agent credentials do not include withdrawal, so {tool} was not run.',
  'agents.refused.place_idempotency_required':
    'Refused: placing an order needs a stable intent key so a repeated message cannot duplicate it.',
  'agents.refused.place_key_conflict': 'Refused: this intent key is already in use for a place on this session, so {tool} was not run.',
  'agents.refused.analytics_from_unset': 'Refused: the dashboard range has no From day — choose one.',
  'agents.refused.analytics_to_unset': 'Refused: the dashboard range has no To day — choose one.',
  'agents.refused.analytics_range_invalid': 'Refused: the dashboard range is not a range of days — check From and To.',
  'agents.refused.log_mine_limit_unset': 'Refused: a page size is required for your activity log — none was given.',
  'agents.refused.cursor_invalid': 'Refused: that page cursor is not valid — ask for the list again from the start.',
  'agents.refused.fee_asset_unset': 'Refused: the fee asset for settled usage is unset, so spend cannot be labelled.',
  'agents.refused.provenance_missing':
    'Refused: {market} could not be read, so an answer about it would have no source. Nothing was run and nothing was charged.',
  'agents.refused.uncertainty_scale_unset':
    'Refused: no uncertainty scale is published for research answers yet. Nothing was run and nothing was charged.',
  'agents.refused.kb_search_limit_unset': 'Refused: a page size is required to search support knowledge — none was given.',
  'agents.refused.overage_grace_exceeded':
    'Refused: {owed} {asset} of earlier usage is still unpaid, more than the {grace} {asset} allowed unpaid, so this run did not start. It is retried on its same charge before each run; add funds if your balance is short.',
  'agents.refused.overage_grace_unset':
    'Refused: {owed} {asset} of earlier usage is still unpaid, and no allowance for unpaid usage is set, so this run did not start. It is retried on its same charge before each run; add funds if your balance is short.',
  'agents.refused.window_sealed':
    'Refused: this session’s usage period is sealed, so it takes no more runs and nothing was called. Open a new session; usage still unpaid is retried on its same charge.',
  'agents.refused.copy_intel.returns_board_refused':
    'Refused: Copy intelligence never ranks leaders by returns. It shows each leader’s disclosed stats from fills. Nothing was run or charged.',
  'agents.error.route_not_found': 'No Sovereign Intelligence route is configured for “{task}”.',
  'agents.error.capability_unavailable': 'The Neural Engine cannot serve this kind of request right now.',
  'agents.error.engine_unavailable': 'The Neural Engine is unavailable. Nothing was run and nothing was charged.',
  'agents.error.window_sealed': 'This usage period is already settled.',
  'agents.error.window_unpaid':
    'A usage window could not be paid, so the session stays open. Add funds: the window is retried on its same charge when you close the session or start a run.',
  'agents.error.request_id_replay':
    'That request was already processed for this session — start a new request rather than reusing the same id.',
  'agents.scanner.empty': 'No markets were provided to rank.',
  'agents.scanner.unavailable': 'Market signals are unavailable right now — quotes are missing or too old to trust.',
  'agents.scanner.tier_closed':
    'This Sovereign Intelligence scanner action is closed until product tier rules are published — nothing was invented or ranked.',
  'agents.scanner.signal_inputs_closed':
    'This Sovereign Intelligence scanner action is closed until market signal input rules are published — nothing was invented or ranked.',
  'agents.scanner.rank_limit_unset': 'Refused: a page size is required to rank markets — none was given.',
  'agents.scanner.tickers_limit_unset': 'Refused: a page size is required to list market quotes — none was given.',
  'agents.merchant.empty': 'No approval-rate samples were provided to watch.',
  'agents.merchant.unavailable': 'Approval-rate metrics are unavailable right now — samples are missing or too old to trust.',
  'agents.copy_intel.empty': 'No leader performance samples were provided.',
  'agents.copy_intel.unavailable': 'Leader stats are unavailable — samples are incomplete or the window is invalid.',
  'agents.navigator.empty': 'Nothing was asked, so nothing was looked up and nothing was charged.',
  'agents.navigator.unavailable': 'Market data is unavailable right now — the navigator will not invent quotes or routes.',
  'agents.navigator.tier_closed':
    'This Sovereign Intelligence navigator action is closed until product tier rules are published — nothing was invented or run.',
  'agents.navigator.markets_limit_unset': 'Refused: a page size is required to list markets — none was given.',
  'agents.support.empty': 'Nothing was asked, so nothing was looked up and nothing was charged.',
  'agents.support.unavailable': 'Support knowledge is unavailable right now — the desk will not invent an answer.',
  'agents.support.comment_refused': 'That comment cannot be posted — missing ticket, empty body, or forbidden invent language.',
  'agents.support.tier_closed':
    'This Sovereign Intelligence support action is closed until product tier rules are published — nothing was read or answered.',
  'agents.support.escalated': 'This one goes to a person — a support ticket has the answer, and nothing was guessed here.',

  'admin.console.reach.module': 'halt a module (stop new commitments on one market)',
  'admin.console.reach.treasury': 'freeze the ledger (stop ALL value movement platform-wide)',
  'admin.console.unconfigured.one': 'This console cannot {reach} — {name} is not set on this app.',
  'admin.console.unconfigured.many': 'This console cannot {reach} — {names} are not set on this app.',
  'admin.console.banner.chip.none': 'Cannot halt anything',
  'admin.console.banner.chip.partial': 'Partly unconfigured',
  'admin.console.banner.title.none': 'This console cannot halt anything. Every switch below is inert.',
  'admin.console.banner.title.partial': 'This console cannot reach every platform switch.',
  'admin.console.banner.item.lead': 'Cannot {reach} — set',
  'admin.console.banner.disclaimer': 'Nothing here is a value: these are variable names on the admin container.',
  'admin.console.plane.reachable': 'Control plane: reachable',
  'admin.console.plane.unconfigured': 'Control plane: not configured',
  'admin.console.plane.unreachable': 'Control plane: unreachable',
} as const;

export type EnCatalog = typeof en;

export type MessageKey = keyof EnCatalog;

export type Catalog = {
  readonly [K in MessageKey]: EnCatalog[K] extends string ? string : PluralMessage;
};

export type PartialCatalog = {
  readonly [K in MessageKey]?: EnCatalog[K] extends string ? string : PluralMessage;
};

export function defineCatalog(messages: Catalog): Catalog {
  return messages;
}

export function definePartialCatalog(messages: PartialCatalog): PartialCatalog {
  return messages;
}

export const MESSAGE_KEYS: readonly MessageKey[] = Object.keys(en) as MessageKey[];

export function isMessageKey(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(en, key);
}

export function isPluralMessage(message: Message | undefined): message is PluralMessage {
  return typeof message === 'object' && message !== null && typeof message.other === 'string';
}

export function coverage(catalog: PartialCatalog): { translated: number; total: number; missing: MessageKey[] } {
  const missing = MESSAGE_KEYS.filter((key) => catalog[key] === undefined);
  return { translated: MESSAGE_KEYS.length - missing.length, total: MESSAGE_KEYS.length, missing };
}

type Placeholders<S extends string> = S extends `${string}{${infer P}}${infer Rest}` ? P | Placeholders<Rest> : never;

export type ParamsOf<M> = M extends string ? Placeholders<M> : M extends PluralMessage ? Placeholders<M['other']> | 'count' : never;

export type ParamsFor<K extends MessageKey> = ParamsOf<EnCatalog[K]>;
