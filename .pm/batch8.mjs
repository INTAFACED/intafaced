// Temporary: one mistake behind each test the later version of the cut still removes that touches money, sign-in, access or an honest figure.
export const batch8 = (m) => {
  const S = 'apps/customer/src/';
  const T = S + 'features/trade/';
  const n = (id, file, find, repl, why) => m(id, 'removed', file, find, repl, why, 'own8');
  n(
    'n-return-out',
    S + 'app/navigation.ts',
    `if (!href || !room || !isSignInDestination(room)) return '/home';`,
    `if (!href || !room || !isSignInDestination(room)) return candidate ?? '/home';`,
    'an address that is not a room of ours is kept as the place to go after signing in',
  );
  n(
    'n-return-origin',
    S + 'app/navigation.ts',
    `|| candidate.startsWith('//') || candidate.includes('\\\\')) return undefined;`,
    `) return undefined;`,
    'an address with two slashes or a backslash is read as a room of ours',
  );
  n(
    'n-margin-twice',
    T + 'screen/futures/venue-risk-logic.ts',
    `...(held ?? []).filter((asset) => asset !== market.marginBalance)`,
    `...(held ?? [])`,
    'the margin balance is offered a second time under another name',
  );
  n(
    'n-close-liq',
    T + 'screen/futures/ticket-summary.ts',
    `!leverage || opens === null || opens === 0n || unsigned`,
    `!leverage || opens === null || unsigned`,
    'an order that only closes shows the liquidation price of a position it never opens',
  );
  n(
    'n-last-zero',
    T + 'screen/futures/position-last.tsx',
    `ticked ?? tape.data?.value[0]?.price ?? null`,
    `ticked ?? '0'`,
    'a position with no last trade read shows a last price of zero',
  );
  n(
    'n-liq-none',
    T + 'venue/venue-words.ts',
    `return 'none' in value && value.none ? t('Liquidation none') : t('Not known');`,
    `return !value.known ? t('Liquidation none') : t('Not known');`,
    'a liquidation price that was not read says the account covers the position',
  );
  n(
    'n-liq-word',
    T + 'positions/AllVenuesPositions.tsx',
    `liquidation: knownText(tv, after.liquidationPrice)`,
    `liquidation: after.liquidationPrice.known ? after.liquidationPrice.value : tv('Liquidation none')`,
    'after moving margin, an unread liquidation price says there is none',
  );
  n(
    'n-part-filled',
    T + 'venue/venue-words.ts',
    `const part = o.order ? partialEnd(o.order) : null;`,
    `const part = null as ReturnType<typeof partialEnd>;`,
    'an order that filled in part says it filled',
  );
  n(
    'n-part-amount',
    T + 'venue/venue-words.ts',
    `unfilled: formatAmount(amount - filled)`,
    `unfilled: formatAmount(amount)`,
    'the part that did not fill is shown as the whole order',
  );
  n(
    'n-sess-silent',
    T + 'venue/VenueSession.tsx',
    `const replaces = line?.offer === 'start' ? session.replaces : null;`,
    `const replaces = line?.offer === 'start' && session.replaces?.startedIn !== 'another_sign_in' ? session.replaces : null;`,
    'starting to trade here ends the session of the other device and nothing says so',
  );
  n(
    'n-chart-price',
    T + 'screen/futures/chart-price.ts',
    `return price === null || onTick === null ? null : snapToTick(price, priceStepOf(market, onTick));`,
    `return onTick;`,
    'an order from the chart is placed at a price the venue refuses',
  );
  n(
    'n-chart-typed',
    T + 'screen/desk/VenueChartOrders.tsx',
    `const tick = priceStepOf(market, p);`,
    `const tick = market.tickSize;`,
    'a typed price between two valid ones is sent on from the chart',
  );
  n(
    'n-journal-round',
    T + 'journal/journal-model.ts',
    `((abs(a) % step) * 2n >= step ? q + 1n : q) * step`,
    `q * step`,
    'the journal cuts an exit price instead of rounding it',
  );
  n(
    'n-room-uncertain',
    T + 'screen/copybots/refusals.ts',
    `return { title: 'We can’t tell if that went through', body: 'Check the list before trying again. Your request is remembered.', code };`,
    `return { title: 'Not sent', body: 'Nothing was changed. Try again.', code };`,
    'a copy or bot request whose answer was lost says nothing was changed',
  );
  n(
    'n-provider-cookie',
    S + 'features/protocol/embedded-wallet/provider-client.ts',
    `      credentials: 'same-origin',\n    });\n    let json`,
    `      credentials: 'omit',\n    });\n    let json`,
    'making a wallet is stopped at the gate in front of the beta',
  );
  n(
    'n-where-net',
    S + 'features/money/screen/WhereSide.tsx',
    `if (wallet.status !== 'connected' || !onVenueNetwork) return <WalletBar />;`,
    `if (wallet.status !== 'connected') return <WalletBar />;`,
    'a wallet on another network reads as connected, with no way to switch',
  );
  n(
    'n-payin-net',
    S + 'features/home/screen/PayYourself.tsx',
    `<dd data-pay-in="network" data-chain-id={String(payIn.chainId)}>\n            {network}`,
    `<dd data-pay-in="network" data-chain-id={String(payIn.chainId)}>\n            {networkLabel(1).name}`,
    'the address to pay in to names another network',
  );
  n(
    'n-payin-min',
    S + 'features/home/screen/PayYourself.tsx',
    `'0'.repeat(payIn.tokenDecimals - 1)`,
    `'0'.repeat(payIn.tokenDecimals)`,
    'the least that can be paid in is ten times off',
  );
  n(
    'n-payin-warn',
    S + 'features/home/screen/PayYourself.tsx',
    `{t('fromWalletWrongChain', { asset: payIn.asset, network })}`,
    `{t('fromWalletNote', { partner, count: String(payIn.confirmations) })}`,
    'nothing says what happens to money sent on another network',
  );
  n(
    'n-home-zero',
    S + 'features/home/screen/home-portfolio.ts',
    `return !venue.retrying || bankHoldsNothing ? { status: 'loading' } : bank;`,
    `return !venue.retrying ? { status: 'loading' } : bank;`,
    'somebody whose money is all at the venue is shown nothing while the venue is still being asked',
  );
  n(
    'n-terms-none',
    S + 'features/pay/P2POrder.tsx',
    `typeof trade.terms === 'string' ? (`,
    `typeof trade.terms !== 'number' ? (`,
    'an order whose terms were never recorded says the seller set none',
  );
  n(
    'n-region-board',
    'apps/admin/src/components/jurisdiction-board.tsx',
    `effectiveRuleFor(module, region)`,
    `effectiveRuleFor(module, region, [])`,
    'the staff board shows a blocked region as open',
  );
  n(
    'n-open-user',
    S + 'app/desk-opening.ts',
    "`${KEY}:${userId ?? 'guest'}`",
    "`${KEY}:${userId === null ? 'guest' : 'person'}`",
    'the markets of one person open for the next one who signs in on this device',
  );
  n(
    'n-sheet-door',
    S + 'app/feature-registry.ts',
    `'/trade/account', '/trade/futures?open=account', '/trade/positions'`,
    `'/trade/account', '/trade/positions'`,
    'the trading account is linked for a person without the venue door',
  );
  n(
    'n-price-age',
    T + 'screen/markets/MarketsList.tsx',
    `if (entry.ticker?.last == null) return null;`,
    `if (entry.ticker?.last == null || isPaused(entry)) return null;`,
    'the price of a market that takes no orders reads like a live one',
  );
  n(
    'n-spot-target',
    T + 'screen/markets/select.ts',
    "${market.venue ? `?quote=${encodeURIComponent(market.quote)}` : ''}",
    '',
    'the spot market of a coin opens without its pair',
  );
  n(
    'n-flatten-pct',
    T + 'screen/futures/flatten-words.ts',
    `const pctShown = pct ?? '—';`,
    `const pctShown = pct ?? '0';`,
    'closing everything names a slippage of zero when it was not read',
  );
  n(
    'n-own-fee',
    T + 'screen/futures/own-rates.ts',
    `m.takerFeeBps : own.takerFeeBps`,
    `m.takerFeeBps : own.makerFeeBps`,
    'a trade is priced with the cheaper fee, so a stop costs more than shown',
  );
  // Noticed by the old tests before main changed the code under them: the same mistakes in today's code.
  n(
    'rev-old2',
    T + 'venue/use-send-review.ts',
    `if (found === 'changed' || tooOld(review)) return readAgain(review, found, true);`,
    `if (found === 'changed' || tooOld(review)) return sendNow(review.value);`,
    'figures that changed since the review are sent anyway',
  );
  n(
    'spot-moved2',
    T + 'screen/desk/VenueSideForm.tsx',
    `if (previewMoved(review.preview.value, now.data.value) || (`,
    `if ((`,
    'figures that moved between review and confirm are sent anyway',
  );
  n(
    'f16528-2',
    S + 'features/home/screen/pay-yourself.ts',
    `const rows = read.flatMap(`,
    `const rows = read.slice(0, 1).flatMap(`,
    'dollars on the second network are not counted',
  );
  n(
    'f16528b-2',
    S + 'features/home/screen/pay-yourself.ts',
    `const unreadNetworks = networks.map(({ name }) => name).filter((name) => !whole.has(name));`,
    `const unreadNetworks = networks.map(({ name }) => name).filter((name) => !whole && name);`,
    'a network that was not read is not named',
  );
  n(
    'f16118-2',
    T + 'screen/desk/VenueOrderChanges.tsx',
    `          <SessionStartHere code={note?.code} onLive={() => void (answered && again(answered))} />\n`,
    ``,
    'cancelling many orders is refused for want of a session with no way on',
  );
  const KEYS = T + 'screen/perps/desk-keys.ts';
  n('w-type-key2', KEYS, `  takesLetters(e.target) ||\n`, ``, 'a letter typed in a field opens an order');
  n(
    'w-dialog-key2',
    KEYS,
    `  pickingFromList(e.target) ||\n  dialogOpen(e.target, doc);`,
    `  pickingFromList(e.target);`,
    'a trading key works behind an open review',
  );
  n('x-keys-off2', KEYS, `  !deskKeysOn() ||\n`, ``, 'a trading key that was switched off still opens an order');
  n(
    'w-book-send2',
    T + 'screen/futures/ticket-keys.ts',
    `pendingTicket.current = fill ? { symbol: shown.symbol, run: (h) => h.fill(s, fill) } : null;`,
    `pendingTicket.current = null;`,
    'a press on another market drops the price and size',
  );
  n(
    'w-key-market2',
    T + 'screen/futures/ticket-keys.ts',
    `pendingTicket.current = { symbol: on.symbol, run: (h) => h.key(s, type) };\n        choose(on.symbol);\n        holdTicket();\n        return;`,
    `setSide(s);`,
    'a key pressed on a second chart trades the first market',
  );
  n(
    'w-unread-kept2',
    T + 'venue/live-listing.ts',
    `read.data?.value ?? (kept && read.failure ? kept.map(withoutFigures) : null)`,
    `read.data?.value ?? null`,
    'one failed list of markets takes the positions off the screen',
  );
};
