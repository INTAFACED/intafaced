// Temporary: a second round, near what got through the first one.
export const batch10 = (m) => {
  const S = 'apps/customer/src/';
  const n = (id, group, file, find, repl, why) => m(id, group, file, find, repl, why, 'own10');
  n(
    'r-price-old',
    'figures',
    S + 'data/poll.ts',
    `Math.max(0, entry.lastGood.seenAt + staleAfter(entry) - now()) + 1,`,
    `2_147_483_000,`,
    'an old price stays current until the next try',
  );
  n(
    'r-price-woke',
    'figures',
    S + 'data/poll.ts',
    `entry.lastGood.seenAt = -Infinity;`,
    `entry.lastGood.seenAt = now();`,
    'an hour-old price counts as new after the computer slept',
  );
  n(
    'r-opening-user',
    'signin',
    S + 'app/desk-opening.ts',
    "const keyOf = (userId: string | null) => `${KEY}:${userId ?? 'guest'}`;",
    'const keyOf = (_userId: string | null) => KEY;',
    "one person's markets open for the next one on the device",
  );
  n(
    'r-ask-down',
    'figures',
    S + 'features/trade/screen/summit/depth-rows.ts',
    `(side === 'bid' ? lower(price, step) : upper(price, step))`,
    `(side === 'bid' ? lower(price, step) : lower(price, step))`,
    'a grouped ask shows a price nobody offers',
  );
  n(
    'r-depth-whole',
    'figures',
    S + 'features/trade/screen/summit/depth-rows.ts',
    `atLeast: i === all.length - 1 && outermost !== price`,
    `atLeast: i < 0 && outermost !== price`,
    'a partly read group is shown as whole',
  );
  n(
    'r-tape-side',
    'figures',
    S + 'features/trade/screen/summit/depth-tape-rows.ts',
    `side: print.takerSide ?? null,`,
    `side: print.takerSide ?? 'sell',`,
    'a trade with no published side counts as a sale',
  );
  n(
    'r-premium-zero',
    'figures',
    S + 'features/trade/screen/futures/VenueFunding.tsx',
    "{row.premium == null ? t('Rule unpublished') : `${percentOf(row.premium)}%`}",
    "{`${percentOf(row.premium ?? '0')}%`}",
    'a premium the venue left out is shown as zero',
  );
  n(
    'r-own-taker',
    'figures',
    S + 'features/trade/screen/futures/own-rates.ts',
    `takerFeeBps: m.takerFeeBps.known ? m.takerFeeBps : own.takerFeeBps,`,
    `takerFeeBps: m.takerFeeBps.known ? m.takerFeeBps : own.makerFeeBps,`,
    "a market order is priced with the maker's lower fee",
  );
  n(
    'r-money-comma',
    'figures',
    S + 'data/format.ts',
    `const locale = options.locale ?? displayLocale();\n  const plus = options.showPlus ?? false;`,
    `const locale = options.locale ?? 'en';\n  const plus = options.showPlus ?? false;`,
    'money on a German screen keeps the English point and comma',
  );
  n(
    'r-shut-open',
    'figures',
    S + 'features/trade/screen/markets/listing-status.ts',
    `if (status && status.sessionOpen === false) return { kind: 'closed', opensAt: status.opensAt };`,
    ``,
    'a market whose session is shut is listed as open',
  );
  n(
    'r-push-away',
    'signin',
    'apps/customer/public/push-sw.js',
    `return url.origin === self.location.origin ? url.href : inbox;`,
    `return url.href;`,
    'a notice opens a page of another site',
  );
  n(
    'r-staff-held',
    'staff',
    'apps/admin/src/lib/trade-ops/order-read.ts',
    `    case 'hold_unknown':\n      return 'open';`,
    `      return 'open';\n    case 'hold_unknown':\n      return 'canceled';`,
    'staff read a held order as cancelled',
  );
  n(
    'r-staff-switch',
    'staff',
    'apps/admin/src/lib/flag-state.ts',
    `  'agents',\n  'bank',\n  'p2p',`,
    `  'agents',\n  'p2p',`,
    'the bank is missing from the modules staff can switch at the edge',
  );
  n(
    'r-timer-lost',
    'service',
    'services/svc-trade/src/spot/cancel-all-after.ts',
    `await host.cancelAllOrders(principal);`,
    ``,
    'a cancel timer that runs out leaves the orders resting',
  );
  n(
    'r-oco-limit',
    'service',
    'services/svc-trade/src/spot/oco-place.ts',
    `if (takeProfit >= stopTrigger || stopLimit < stopTrigger) {`,
    `if (takeProfit >= stopTrigger) {`,
    'a buy with a stop and a target holds less than the stop may cost',
  );
};
