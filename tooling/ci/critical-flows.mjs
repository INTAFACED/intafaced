/**
 * The browser walks a pull request waits for (Nino, 19 Dec 2026, project-state#5091; project-state#5207). A change to
 * these paths runs the walks beside them, and any other change runs none: main runs every walk right after the merge,
 * reverts what breaks one, and the beta takes only a version that passed. `PR_JOURNEYS=all` (a repository variable)
 * brings every walk back on pull requests.
 */
const app = (p) => `apps/customer/src/${p}`;
const money = (p) => app(`features/money/${p}`);
const trade = (p) => app(`features/trade/${p}`);
const wallet = (p) => app(`features/protocol/${p}`);
/** A whole service but the rooms named, so a new file in it counts until someone says it can't break the flow. */
const service = (name, rooms) => `services/${name}/(src/(?!(${rooms})/)|drizzle/)`;
const contracts = (p) => `packages/contracts/src/${p}`;

export const CRITICAL = [
  {
    flow: 'sign-in and permissions',
    paths: [
      app('features/session/'),
      app('features/public/(way-in|[^/]*(auth|sign-?(in|up)|second-?step|device-?approval|password|mfa))'),
      app('features/account/[^/]*(auth|passkey|sign-?in|session|step-?up|mfa)'),
      app('app/(way-in|SignInPanel|SessionNotice)'),
      service('svc-identity', 'affiliates|agents|membership|ops|orgs|preferences|profile|rank|waitlist'),
      app('shared/(device-(session|signing)-key|passkey|step-up)'),
      'packages/ui/src/lit/components/auth-parts',
      'services/svc-edge/src/',
      'packages/auth/src/',
      contracts(
        '(auth|oauth|service-auth|step-up|customer-(account-security|session|step-up)|identity-(?!(affiliates|learner|membership|preferences|profile|rank|wait|watch)))',
      ),
    ],
    walks: ['J-identity-01.pw.mjs', 'J-identity-02.pw.mjs'],
  },
  {
    flow: 'deposit and withdraw with my own wallet',
    paths: [
      money('(move/|[^/]*(deposit|withdraw))'),
      trade('(account/move|venue/)'),
      wallet('(venue|venue-wallet|embedded-wallet)/(?!profit)'),
      'services/svc-protocol/src/([^/]*$|(accounts|address-book|chain|db|embedded-wallet|networks|session|venue[^/]*|wallet-tx)/)',
      'packages/venue-(contracts|hyperliquid|sim)/src/',
      contracts('protocol-(embedded|sessions|trading-session|venue|wallet)'),
    ],
    walks: ['J-wallet-09.pw.mjs', 'J-wallet-24.pw.mjs'],
  },
  {
    flow: 'withdraw through a partner',
    paths: [
      money('(add-?money|cash-?out|partner|ramps/)'),
      'crates/svc-bank/src/([^/]*$|(door|partner|ramps))',
      contracts('bank-(cash-out|deposit|holds|internal-withdrawal|partner|ramps)'),
    ],
    walks: ['J-wallet-01-partner-withdraw.pw.mjs'],
  },
  {
    flow: 'deposit and withdraw on our own books',
    paths: ['services/svc-pay/src/(custody|withdrawal|rails/deposit)', contracts('(custody|withdrawal|pay-(custody|deposit|withdrawal))')],
    walks: ['J-wallet-01-custodial.pw.mjs', 'J-wallet-05-send.pw.mjs'],
  },
  {
    flow: 'withdraw locked profit',
    paths: [wallet('venue-wallet/profit'), 'services/svc-trade/src/venue/profit-lock', contracts('trade-profit-lock')],
    walks: ['J-wallet-26.pw.mjs'],
  },
  {
    flow: 'place, cancel and flatten an order',
    paths: [
      trade('(account|orders|positions|permissions|risk|venue)/'),
      trade('screen/(buy|convert|desk|futures|venue-trade)/'),
      trade('screen/perps/[^/]*(order|ticket|flatten|position|trading-keys)'),
      trade('[^/]*(ticket|draft|trade-|venue)'),
      service(
        'svc-trade',
        'admin|agents|algo|closure|copy|greeks|grid|market-facts|mm|otc|outcomes|quant|recurring|signals|statements|support',
      ),
      'crates/(svc-matching|trade-signer)/',
      'packages/(venue-(adapter|contracts|hyperliquid|sim)|exchange-contract)/src/',
      contracts('(order-enums|spot-order|trade-(account|call|convert|cool|daily|desk|entry|errors|futures|limit|margin|own-agents|venue))'),
    ],
    walks: [
      'J-cex-spot-01-hl-venue.pw.mjs',
      'J-cex-spot-01.pw.mjs',
      'J-cex-spot-05.pw.mjs',
      'J-derivatives-01-hl-orders-venue.pw.mjs',
      'J-derivatives-01-hl-venue.pw.mjs',
      'J-derivatives-01-venue.pw.mjs',
      'J-derivatives-04-venue.pw.mjs',
      'J-derivatives-33.pw.mjs',
    ],
  },
  {
    flow: 'what I hold',
    paths: [
      money('(holdings|screen/([^/]*(balance|portfolio|holding|where|total|standing|held|partner-read|set-?aside|money-?(room|part))))'),
      app('features/home/screen/(balance|home-portfolio|PortfolioWorkspace)'),
      'packages/(portfolio-view|money-math)/src/',
      'services/svc-ws/src/(?!(public|depth|drop-copy|test-support)/|sbe|depth)',
      contracts('(bank-portfolio|ledger-holdings|protocol-portfolio)'),
    ],
    walks: ['J-portfolio-01-venue.pw.mjs', 'J-wallet-01.pw.mjs', 'J-wallet-01-custody-off-agreement.pw.mjs'],
  },
  {
    flow: 'our own ledger and order book',
    paths: ['crates/(svc-ledger|svc-matching)/', 'packages/(ledger-client|money-math)/src/'],
    walks: [
      'J-derivatives-01-custodial.pw.mjs',
      'J-derivatives-04-custodial.pw.mjs',
      'J-portfolio-01-custodial.pw.mjs',
      'J-wallet-01-custodial.pw.mjs',
    ],
  },
  {
    flow: 'the stack every walk runs on',
    paths: [
      'tooling/scripts/(local-stack-|local-test-|journey-(world|shards|market-past))',
      'tooling/ci/journey-shard\\.sh$',
      'apps/customer/tests/real-app/(?!.*\\.pw\\.mjs$)',
      '\\.github/(workflows/real-app-journeys\\.yml$|actions/)',
      'packages/(config|db|events|service-kit)/src/',
      'crates/service-kit/',
      app('(main\\.tsx|app/App\\.tsx|shared/api\\.ts|data/fetchers\\.ts)$'),
    ],
    walks: ['J-cex-spot-01.pw.mjs'],
  },
];

/** Tests, words, styles and pictures: none of them can place an order or move money. */
const QUIET =
  /\.(test|spec|compare|testkit|fixtures|test-util|golden|pw|config)\.|\/(harness|testing|tests|__tests__|fixtures)\/|copy\.tsx?$|\.(css|md|html)$/;
const real = (p) => p.startsWith('apps/customer/tests/real-app/') || !QUIET.test(p);
const RULES = CRITICAL.map(({ flow, paths, walks }) => ({ flow, walks, at: new RegExp(`^(${paths.join('|')})`, 'i') }));

/** The flows a change can break, each with the first of its paths that says so. */
export const flowsOf = (paths) =>
  RULES.flatMap(({ flow, walks, at }) => {
    const path = [...(paths ?? [])].map(String).find((p) => real(p) && at.test(p));
    return path ? [{ flow, walks, path }] : [];
  });
