// Temporary: the third batch, aimed at what the browser walks that leave with the cut check with real presses.
export const batch3 = (m, F, S) => {
  const own = (id, group, file, find, repl, why) => m(id, group, file, find, repl, why, 'own3');
  const T = F + 'trade/';
  own(
    'w-type-key',
    'trade',
    T + 'screen/perps/desk-keys.ts',
    `e.metaKey || typing(e.target) || dialogOpen(e.target, doc);`,
    `e.metaKey || dialogOpen(e.target, doc);`,
    'a letter typed in a field opens an order',
  );
  own(
    'w-dialog-key',
    'trade',
    T + 'screen/perps/desk-keys.ts',
    `e.metaKey || typing(e.target) || dialogOpen(e.target, doc);`,
    `e.metaKey || typing(e.target);`,
    'a trading key works behind an open review',
  );
  own(
    'w-repeat-key',
    'trade',
    T + 'screen/perps/desk-keys.ts',
    `return e.repeat && !DESK_LAYOUT_KEY_ACTIONS.includes(action) ? null : action;`,
    `return action;`,
    'a held key asks for order after order',
  );
  own(
    'w-letgo',
    'trade',
    T + 'screen/perps/trading-keys.ts',
    `    if (holding.current === null || e.code !== holding.current) return;\n    holding.current = null;\n    handles.letGoFlatten();`,
    `    if (holding.current === null || e.code !== holding.current) return;\n    holding.current = null;`,
    'letting the flatten key go does not stop it',
  );
  own(
    'w-flat-scope',
    'trade',
    T + 'screen/futures/VenueFlatten.tsx',
    `void review.open({ only, retry: null });`,
    `void review.open({ only: null, retry: null });`,
    'the flatten key closes every market, not the one on screen',
  );
  own(
    'w-flat-hold',
    'trade',
    T + 'screen/futures/VenueFlatten.tsx',
    `    }, FLATTEN_HOLD_MS);`,
    `    }, 0);`,
    'flatten needs no hold any more',
  );
  own(
    'w-again-market',
    'trade',
    T + 'screen/futures/DeskContracts.tsx',
    `return listed ? () => toTicketOn(listed)(order.side, fill) : null;`,
    `return listed ? () => toTicketOn(market)(order.side, fill) : null;`,
    'placing an old order again lands on the market on screen',
  );
  own(
    'w-again-side',
    'trade',
    T + 'screen/futures/DeskContracts.tsx',
    `return listed ? () => toTicketOn(listed)(order.side, fill) : null;`,
    `return listed ? () => toTicketOn(listed)(side, fill) : null;`,
    'placing an old order again takes the side of the ticket',
  );
  own(
    'w-again-close',
    'trade',
    T + 'screen/futures/VenueBlotter.tsx',
    `if (order.trigger || order.reduceOnly) return null;`,
    `if (order.trigger) return null;`,
    'placing a closing order again opens a position',
  );
  own(
    'w-hidden-select',
    'trade',
    T + 'screen/futures/VenueBlotter.tsx',
    `selected={(shownOrders?.value ?? []).filter(`,
    `selected={(account.openOrders.data?.value ?? []).filter(`,
    'orders that are not on screen are cancelled with the ticked ones',
  );
  own(
    'w-draft-market',
    'trade',
    T + 'screen/futures/VenueTicket.tsx',
    '    `${status.venue.id}:${market.symbol}`,\n    blankDraft(',
    '    `${status.venue.id}`,\n    blankDraft(',
    'the stop and price typed for one market stay on the next',
  );
  own(
    'w-ticket-key',
    'trade',
    T + 'screen/futures/DeskContracts.tsx',
    'key={`t:${status.venue.id}:${owner.toLowerCase()}:${market.symbol}`}',
    'key={`t:${status.venue.id}:${owner.toLowerCase()}`}',
    'the ticket keeps its old values when the market changes',
  );
  own(
    'w-unread-kept',
    'trade',
    T + 'screen/futures/VenueFuturesDesk.tsx',
    `(kept && markets.failure ? kept.map(withoutFigures) : null);`,
    `null;`,
    'one failed list of markets takes the positions off the screen',
  );
  own(
    'w-unread-desk',
    'trade',
    T + 'screen/futures/VenueFuturesDesk.tsx',
    `  if (!markets.data)\n    return (\n      <PublicListingDesk`,
    `  if (!markets.data && markets.data === undefined)\n    return (\n      <PublicListingDesk`,
    'with the list of markets down nobody can close or cancel',
  );
  own(
    'w-stale',
    'trade',
    T + 'venue/shared-read.ts',
    `if (entry.snapshot.data === null || fresh(entry)) return;`,
    `if (entry.snapshot.data === null || fresh(entry) || entry.goodAt !== null) return;`,
    'an old price and position stay on screen as if they were live',
  );
  own(
    'w-silent-empty',
    'trade',
    T + 'screen/futures/VenueBlotter.tsx',
    `{rows.length === 0 && !positions ? (`,
    `{rows.length === 0 && !positions && !failure ? (`,
    'positions that could not be read are shown as no positions',
  );
  own(
    'w-tif-default',
    'trade',
    T + 'screen/futures/VenueTicket.tsx',
    `const limitTif = ticketTimeInForce(draft.tif ?? chosenTif, view.orders, market.timeInForce);`,
    `const limitTif = ticketTimeInForce(draft.tif ?? chosenTif, undefined, market.timeInForce);`,
    'a saved post-only choice is forgotten, so the order takes and pays more',
  );
  own(
    'w-hide',
    'permission',
    T + 'venue/VenueKit.tsx',
    `return hidden ?? desk.hideBalances;`,
    `return hidden ?? false;`,
    'hidden balances are shown on the desk',
  );
  own(
    'w-book-side',
    'trade',
    T + 'screen/perps/PerpsChart.tsx',
    `layers.toTicket(side === 'ask' ? 'buy' : 'sell', { price, size: pickSize(price, side) });`,
    `layers.toTicket(side === 'ask' ? 'sell' : 'buy', { price, size: pickSize(price, side) });`,
    'a press on the book fills the ticket on the wrong side',
  );
  own(
    'w-book-send',
    'trade',
    T + 'screen/futures/ticket-keys.ts',
    `      pendingTicket.current = fill ? (h) => h.fill(s, fill) : null;`,
    `      pendingTicket.current = null;`,
    'a press on another market drops the price and size',
  );
  own(
    'w-key-market',
    'trade',
    T + 'screen/futures/ticket-keys.ts',
    `        pendingTicket.current = (h) => h.key(s, type);\n        choose(on.symbol);`,
    `        pendingTicket.current = (h) => h.key(s, type);`,
    'a key pressed on a second chart trades the first market',
  );
  own(
    'w-key-price',
    'trade',
    T + 'screen/futures/VenueTicket.tsx',
    `const meets = on === 'buy' ? book?.ask : book?.bid;`,
    `const meets = on === 'buy' ? book?.bid : book?.ask;`,
    'a limit key uses the price of the wrong side',
  );
  own(
    'w-kept-draft-owner',
    'trade',
    T + 'screen/futures/ticket-draft.ts',
    'const nameOf = (owner: string) => `if.venue.ticket.${owner.toLowerCase()}`;',
    'const nameOf = (owner: string) => `if.venue.ticket.${owner.length}`;',
    'the next wallet opens with the order the last one typed',
  );
};
