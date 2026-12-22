// Mistakes for the sixteen lint rules that go, and for the payment code the deleted simulator and merchant kit loaded.
const A = 'apps/customer/src/';
const P = 'services/svc-pay/src/';
const c = '@intafaced/customer';
const p = '@intafaced/svc-pay';
const i = '@intafaced/svc-identity';
const m = (id, hurt, pkg, file, what, ...edits) => ({ id, hurt, pkg, file, what, edits });
const own = (id, file, what, imp, ...rest) => m(id, 'fault people met', c, A + file, what, ...(imp ? [imp] : []), ...rest);
export default [
  own('C01', 'features/money/screen/TradeTabs.tsx', "a person with a made wallet sees none of their trades in Money's Trades tab", null, [
    'function VenueFills({ asset }: { asset: string | null }) {\n  const owner = useTradingAddress();',
    'function VenueFills({ asset }: { asset: string | null }) {\n  const owner = useOwner();',
  ]),
  own(
    'C02',
    'features/home/screen/HomeStanding.tsx',
    'a person with a made wallet sees no standing on Home',
    [
      "import { useOwnMadeWalletConnectedOnEveryDevice, useTradingAddress } from '../../trade';",
      "import { useOwnMadeWalletConnectedOnEveryDevice, useOwner } from '../../trade';",
    ],
    ['const owner = useTradingAddress();', 'const owner = useOwner();'],
  ),
  own(
    'C03',
    'features/trade/positions/AllVenuesPositions.tsx',
    'a person with a made wallet is told to connect one instead of seeing their positions',
    ['knownText, useTradingAddress, useVenueApi', 'knownText, useOwner, useVenueApi'],
    ['const owner = useTradingAddress();', 'const owner = useOwner();'],
  ),
  own(
    'C04',
    'features/money/screen/activity-reading.ts',
    "a person with a made wallet sees none of the venue's activity",
    ['useEventTime, useTradingAddress, useVenueApi', 'useEventTime, useOwner, useVenueApi'],
    ['const owner = useTradingAddress();', 'const owner = useOwner();'],
  ),
  own(
    'C05',
    'features/more/AgentAccess.tsx',
    'a person with a made wallet sees no agents with access',
    null,
    ['  const owner = useTradingAddress();', '  const owner = useOwner();'],
    ['WalletBar, useTradingAddress }', 'WalletBar, useOwner }'],
  ),
  own(
    'C06',
    'features/notifications/screen/AlertsDesk.tsx',
    "price alerts show our own book's prices, not the venue's",
    [
      "import { num, useMarketCatalogue, openSpot, type Loadable, type TickerRow } from '../../../data';",
      "import { num, openSpot, type Loadable, type TickerRow } from '../../../data';\nimport { useMarkets, useTickers } from '../../../data/hooks';",
    ],
    ['openSpot(useMarketCatalogue())', 'openSpot({ markets: useMarkets(), tickers: useTickers() })'],
  ),
  own(
    'C07',
    'app/Finder.tsx',
    "the search box finds our own book's markets, so nothing on the beta",
    [
      "import { useSparklines } from '../data/hooks';\nimport { everyMarket, useMarketCatalogue } from '../data/market-catalogue';",
      "import { useMarkets, useSparklines, useTickers } from '../data/hooks';\nimport { everyMarket, type MarketCatalogue } from '../data/market-catalogue';",
    ],
    [
      '  const catalogue = useMarketCatalogue();',
      "  const ownMarkets = useMarkets();\n  const ownTickers = useTickers();\n  const catalogue = useMemo<MarketCatalogue>(\n    () => ({ markets: ownMarkets, tickers: ownTickers, perpetuals: { status: 'empty' }, source: 'own' }),\n    [ownMarkets, ownTickers],\n  );",
    ],
  ),
  own('C08', 'features/home/screen/AssetPane.tsx', 'Trade on an asset opens a pair that may not be listed', null, [
    '<a href="/trade">',
    '<a href="/trade/spot/BTC-USDT">',
  ]),
  own(
    'C09',
    'features/trade/venue-api.ts',
    "a person's positions are read through the beta's one address again, which the venue limits",
    null,
    ["ownRead('positions', '/positions',", "read('/positions',"],
  ),
  own('C10', 'features/trade/venue-api.ts', "a person's fills are read through the beta's one address again", null, [
    "ownRead('fills', '/fills',",
    "read('/fills',",
  ]),
  own('C11', 'features/trade/venue-api.ts', "a person's open orders are read through the beta's one address again", null, [
    "ownRead('openOrders', '/orders/open',",
    "read('/orders/open',",
  ]),
  own(
    'C12',
    'features/trade/staking/StakingRoom.tsx',
    'staking draws a wallet bar of its own, which misses the next wallet fix',
    ['import { WalletBar, useOwner,', 'import { useOwner,'],
    [
      'export function StakingRoom(',
      'function StakingWalletBar() {\n  return <p className="lt-hint">Connect a wallet</p>;\n}\n\nexport function StakingRoom(',
    ],
    ['<WalletBar />', '<StakingWalletBar />'],
  ),
  m(
    'C13',
    'money',
    p,
    P + 'payment-service/settlement-status.ts',
    'a failed settlement is passed over without an error',
    [
      "    case 'failed':\n      moved = await tx`\n        UPDATE pay.settlements\n           SET status = 'failed', payout_attempts = COALESCE(${move.payoutAttempts ?? null}::int, payout_attempts),\n               failed_at = now(), failure_code = ${move.failureCode}, updated_at = now()\n         WHERE id = ${settlementId} AND status::text = ANY(${from})\n        RETURNING id`;\n      break;\n    default: {\n      const unhandled: never = move;\n      throw new Error(`unhandled settlement move ${JSON.stringify(unhandled)}`);\n    }",
      '',
    ],
    ['let moved: readonly unknown[];', 'let moved: readonly unknown[] = [1];'],
  ),
  m(
    'C14',
    'money',
    p,
    P + 'payment-service/refund-dispute-gate.ts',
    'a dispute plan that was cancelled still holds the refund',
    ["      case 'chargeback.opening_plan_voided':\n        livePlans.delete(disputeId);\n        break;\n", ''],
    [
      '      default: {\n        const unhandled: never = event;\n        throw new Error(`unhandled ${String(unhandled)}`);\n      }\n',
      '',
    ],
  ),
  m('C15', 'money', p, P + 'payment-service/chargebacks.ts', "a dispute's booked effect is passed over", [
    "      case 'chargeback.ledger_effect': {\n        const disputeId = stringField(payload, 'disputeId');\n        if (disputeId) {\n          if (stringField(payload, 'openingTxId')) bookedDisputes.add(disputeId);\n          if (stringField(payload, 'wonTxId')) wonDisputes.add(disputeId);\n        }\n        break;\n      }\n      default: {\n        const unhandled: never = event;\n        throw new Error(`unhandled ${String(unhandled)}`);\n      }\n",
    '',
  ]),
  m(
    'C16',
    'second factor',
    i,
    'services/svc-identity/src/auth/auth-service.ts',
    'an account with only a passkey counts as having no second factor',
    [
      '    const rows = FactorGateRow.array().parse(await this.sql`SELECT totp_secret, webauthn_creds FROM users WHERE id = ${userId}`);\n    if (!rows[0])',
      '    const rows = (await this.sql`SELECT totp_secret FROM users WHERE id = ${userId}`) as unknown as z.infer<typeof FactorGateRow>[];\n    if (!rows[0])',
    ],
  ),
  m('C17', 'permissions', c, A + 'features/account/SecurityDesk.tsx', "signing out another device calls a name that doesn't exist", [
    'await api.call(IDENTITY_REVOKE_SESSION_FAMILY, { familyId });',
    "await api.mutate<{ revoked: boolean }>('identity', 'auth.revokeSessionFamly', { familyId });",
  ]),
  m('C18', 'permissions', p, P + 'public-rest.ts', "a founder's route is published in the merchants' API", [
    '  app.get(\n    `${BASE}/payments/:id`,',
    "  app.get(\n    `${BASE}/founderAdmin/metrics`,\n    { schema: { tags: ['payments'], summary: 'Founder metrics', response: { 200: balanceSchema } } },\n    async (_req, reply) => reply.send({}),\n  );\n\n  app.get(\n    `${BASE}/payments/:id`,",
  ]),
  m('C19', 'money', p, P + 'public-rest.ts', "the merchants' API says an amount is a number", [
    "amount: { type: 'string', description: 'Decimal string. Never minor units, never a number (ADR §2.3).' },",
    "amount: { type: 'number', description: 'Decimal string. Never minor units, never a number (ADR §2.3).' },",
  ]),
  m('C20', 'money', p, P + 'public-rest.ts', "the merchants' API no longer asks for a key against paying twice", [
    "        summary: 'Create a payment',\n        description: 'Requires `Idempotency-Key`. Calls the same `PayService.createPayment` the tRPC router uses.',\n        headers: idempotencyHeaderSchema,",
    "        summary: 'Create a payment',\n        description: 'Requires `Idempotency-Key`. Calls the same `PayService.createPayment` the tRPC router uses.',",
  ]),
  m('C21', 'money', p, P + 'rails/crypto-native.ts', 'each try of a payout has a new key, so a retry pays twice', [
    '    return `pay.payout:${s.settlementId}`;',
    '    return `pay.payout:${s.settlementId}:${Date.now()}:${Math.random()}`;',
  ]),
  m('C22', 'money', p, P + 'rails/crypto-native.ts', 'a payout with an unknown outcome is called refused, so it is sent again elsewhere', [
    "          failureCode: 'rail.refused',\n          failureReason: err.message,\n          at: this.now(),\n        });\n      throw new RailOutcomeUnknownError(err);\n    }\n  }\n\n  verifyWebhook",
    "          failureCode: 'rail.refused',\n          failureReason: err.message,\n          at: this.now(),\n        });\n      return railFailure({ railRef: '', amount: s.amount, assetId: s.assetId, failureCode: 'rail.refused', failureReason: String(err), at: this.now() });\n    }\n  }\n\n  verifyWebhook",
  ]),
];
