// Temporary: the third round, behind every removed small test left that checks a figure, a state or whose data is shown.
export const batch11 = (m) => {
  const S = 'apps/customer/src/';
  const F = S + 'features/';
  const n = (id, group, file, find, repl, why) => m(id, group, file, find, repl, why, 'own11');
  n(
    'q-trend',
    'figures',
    F + 'home/screen/app-parts.tsx',
    `return way === 'up' ? 'gain' : way === 'down' ? 'loss' : 'flat';`,
    `return way === 'up' ? 'gain' : way === 'down' ? 'gain' : 'flat';`,
    'a falling market is drawn as a gain',
  );
  n(
    'q-status-none',
    'figures',
    F + 'public/status-room/StatusRoom.tsx',
    `name={copy.t('failed')}`,
    `name={copy.t('none')}`,
    'a failed read of the market states says there are none',
  );
  n(
    'q-search-user',
    'signin',
    F + 'more/SupportHelpArticles.tsx',
    `return kept && kept.userId === userId && typeof`,
    `return kept && typeof`,
    "one account's kept search is shown to the next",
  );
  n(
    'q-view-user',
    'signin',
    F + 'trade/screen/markets/view-state.ts',
    "`markets-view:${userId ?? 'guest'}`",
    "`markets-view:${userId ? 'all' : 'guest'}`",
    "one account's saved market view opens for the next",
  );
  n(
    'q-mark-high',
    'figures',
    F + 'charts/screen/mark-candles.ts',
    `dec(sample.price)! > dec(row[2])! ? sample.price : row[2],`,
    `dec(sample.price)! < dec(row[2])! ? sample.price : row[2],`,
    'the highest mark of a bar is not the highest',
  );
  n(
    'q-room-twice',
    'money',
    F + 'money/MoneyRoutes.tsx',
    `restorePendingOutcomes(userId).then(\n            () => ({ ok: true, data: null }),`,
    `restorePendingOutcomes(userId).then(\n            () => (setRevision((value) => value + 1), { ok: true, data: null }),`,
    'a bank room starts again under the person when an unconfirmed payment is looked up',
  );
  n(
    'q-tier-made',
    'figures',
    F + 'public/FeesPage.tsx',
    `const owner = mode.mode === 'on' ? wallet.address : null;`,
    `const owner = mode.mode === 'on' && wallet.source !== 'made' ? wallet.address : null;`,
    'somebody with a wallet made here is not shown their own fees',
  );
  n(
    'q-quote-blank',
    'figures',
    F + 'notifications/screen/MarketQuote.tsx',
    `{fmtPrice(value, tickSize)} {quote}`,
    `{fmtPrice(value ?? '0', tickSize)} {quote}`,
    'a side of the book without an offer is priced at zero',
  );
  n(
    'q-bound-mil',
    'figures',
    F + 'trade/screener/model.ts',
    `const zeros = ZEROS[unit.toLowerCase()] ?? 0;`,
    `const zeros = 0;`,
    'ten million typed as 10m filters by ten',
  );
  n(
    'q-verify-step',
    'signin',
    F + 'notifications/screen/ChannelCard.tsx',
    `useState<Mode>(view.facts.target && !view.facts.target.verified ? 'verify' : 'idle')`,
    `useState<Mode>('idle')`,
    'an address waiting for its code offers no place to type it',
  );
  n(
    'q-key-name',
    'signin',
    F + 'developers/order-sample.ts',
    `os.environ["INTAFACED_API_SIGNING_SECRET"]`,
    `os.environ["INTAFACED_API_SECRET"]`,
    'the order sample reads a name the key file does not have',
  );
  n(
    'q-invite-up',
    'signin',
    F + 'public/PublicRoutes.tsx',
    `&& path !== '/register' && path !== '/invite';`,
    `&& path !== '/register';`,
    'an invitation offers a sign-up that loses the invitation',
  );
  n(
    'q-maintenance',
    'figures',
    S + 'shared/market-maintenance.ts',
    `(raw.status !== 'scheduled' && raw.status !== 'in_progress')`,
    `raw.status !== 'in_progress'`,
    'a planned maintenance of a market is not told',
  );
  n(
    'q-slow-down',
    'figures',
    S + 'data/poll.ts',
    `const early = entry.snapshot.status === 'error' && !entry.failure?.slowDown && entry.fails`,
    `const early = entry.snapshot.status === 'error' && entry.fails`,
    'a read the venue asked to slow down is asked again early',
  );
  n(
    'q-candle-other',
    'figures',
    F + 'charts/screen/live-candles.ts',
    `if (now.refused || frame.interval !== interval || (`,
    `if (now.refused || (`,
    'a live candle of another interval is drawn',
  );
  n(
    'q-staff-origin',
    'staff',
    'apps/admin/src/middleware.ts',
    `return new URL(process.env.ADMIN_ORIGIN ?? '').origin;`,
    `return request.nextUrl.origin;`,
    'staff are sent to an address that opens only inside',
  );
  n(
    'q-sub-delete',
    'packages',
    'packages/contracts/src/customer-account-sub-account-delete.ts',
    `deleted: z.literal(true)`,
    `deleted: z.boolean()`,
    'a sub-account that was kept is told as deleted',
  );
  n(
    'q-chain-loading',
    'packages',
    'packages/contracts/src/protocol-blockers.ts',
    `: source.status === 'loading'\n            ? 'checking'`,
    `: source.status === 'loading'\n            ? 'ok'`,
    'a chain check that has not answered counts as passed',
  );
  n(
    't-slash-key',
    'money',
    S + 'shared/search-entry.ts',
    `if (!event.repeat) field.focus();\n    },\n    true,\n  );`,
    `if (!event.repeat) field.focus();\n    },\n  );`,
    'the key for search reaches a trading key first',
  );
  n(
    't-keys-record',
    'money',
    S + 'shared/view-sync.ts',
    `  'soundTrading',\n  'deskKeys',\n];`,
    `  'soundTrading',\n];`,
    'trading keys switched off on one device still work on the next',
  );
  n(
    't-confirm-off',
    'money',
    F + 'account/View.tsx',
    `checked onChange={() => setSendStaysOn(true)}`,
    `checked={!sendStaysOn} onChange={() => setSendStaysOn(true)}`,
    'the review before sending looks switched off',
  );
  n(
    't-data-gaps',
    'figures',
    F + 'developers/data-downloads/DataDownloadsRoom.tsx',
    `{row.gaps.length === 0 ? (`,
    `{row.gaps.length >= 0 ? (`,
    'a data file with gaps says it has none',
  );
};
