// The browser walks a pull request waits for (Nino, 19 Dec 2026, project-state#5091): a change to these paths runs every
// walk of the journeys beside them, and any other change runs none. Main runs every walk right after the merge and
// tells the pull request that broke one, and the beta takes only a version that passed. This is the only such list: the run and the
// merge seal both pick from it (journey-pick.mjs).
const app = (p) => `apps/customer/src/${p}`;
const money = (p) => app(`features/money/${p}`);
const trade = (p) => app(`features/trade/${p}`);
const wallet = (p) => app(`features/protocol/${p}`);
// A whole service but the rooms named, so a new file in it counts until someone says it can't break the flow.
const service = (name, rooms) => `services/${name}/(src/(?!(${rooms})/)|drizzle/)`;
const contracts = (p) => `packages/contracts/src/${p}`;
export const STACK = 'the stack every walk runs on';

export const CRITICAL = [
  {
    flow: 'sign-in and permissions',
    paths: [
      app('features/session/'),
      app('features/public/(way-in|[^/]*(auth|sign-?(in|up)|second-?step|device-?approval|password|mfa))'),
      app('features/account/[^/]*(auth|passkey|sign-?in|session|step-?up|mfa)'),
      app('app/(way-in|SignInPanel|SessionNotice)'),
      app('next/(boot|live/)'),
      service('svc-identity', 'affiliates|agents|membership|ops|orgs|preferences|profile|rank|waitlist'),
      app('shared/(device-(session|signing)-key|passkey|step-up)'),
      'packages/ui/src/lit/components/auth-parts',
      'services/svc-edge/src/',
      'packages/auth/src/',
      contracts(
        '(auth|oauth|service-auth|step-up|customer-(account-security|session|step-up)|identity-(?!(affiliates|learner|membership|preferences|profile|rank|wait|watch)))',
      ),
    ],
    journeys: ['J-identity-01', 'J-identity-02'],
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
    journeys: ['J-wallet-09', 'J-wallet-24'],
  },
  {
    flow: 'withdraw through a partner',
    paths: [
      money('(add-?money|cash-?out|partner|ramps/)'),
      'crates/svc-bank/src/([^/]*$|(door|partner|ramps))',
      contracts('bank-(cash-out|deposit|holds|internal-withdrawal|partner|ramps)'),
    ],
    journeys: ['J-wallet-01'],
  },
  {
    flow: 'deposit and withdraw on our own books',
    paths: ['services/svc-pay/src/(custody|withdrawal|rails/deposit)', contracts('(custody|withdrawal|pay-(custody|deposit|withdrawal))')],
    journeys: ['J-wallet-01'],
  },
  {
    flow: 'withdraw locked profit',
    paths: [wallet('venue-wallet/profit'), 'services/svc-trade/src/venue/profit-lock', contracts('trade-profit-lock')],
    journeys: ['J-wallet-26'],
  },
  {
    flow: 'place, cancel and flatten an order',
    paths: [
      trade('(account|orders|positions|permissions|risk|venue)/'),
      trade('screen/(buy|convert|desk|futures|venue-trade)/'),
      trade('screen/perps/[^/]*(order|ticket|flatten|position|trading-keys)'),
      trade('[^/]*(ticket|draft|trade-|venue)'),
      app('next/'), // the whole new front: every room of it can prepare or send an order
      service(
        'svc-trade',
        'admin|agents|algo|closure|copy|greeks|grid|market-facts|mm|otc|outcomes|quant|recurring|signals|statements|support',
      ),
      'crates/(svc-matching|trade-signer)/',
      'packages/(venue-(adapter|contracts|hyperliquid|sim)|exchange-contract)/src/',
      contracts('(order-enums|spot-order|trade-(account|call|convert|cool|daily|desk|entry|errors|futures|limit|margin|own-agents|venue))'),
    ],
    journeys: ['J-cex-spot-01', 'J-cex-spot-05', 'J-derivatives-01', 'J-derivatives-04', 'J-derivatives-33'],
  },
  {
    flow: 'what I hold',
    paths: [
      money('(holdings|screen/([^/]*(balance|portfolio|holding|where|total|standing|held|partner-read|set-?aside|money-?(room|part))))'),
      app('features/home/screen/(balance|home-portfolio|PortfolioWorkspace)'),
      'packages/money-math/src/',
      'services/svc-ws/src/(?!(public|depth|drop-copy|test-support)/|depth)',
      contracts('(bank-portfolio|ledger-holdings|protocol-portfolio)'),
    ],
    journeys: ['J-portfolio-01', 'J-wallet-01'],
  },
  {
    flow: 'our own ledger and order book',
    paths: ['crates/(svc-ledger|svc-matching)/', 'packages/(ledger-client|money-math)/src/'],
    journeys: ['J-derivatives-01', 'J-derivatives-04', 'J-portfolio-01', 'J-wallet-01'],
  },
  {
    flow: STACK,
    paths: [
      'tooling/scripts/(local-stack-|local-test-|journey-(world|shards|market-past))',
      'tooling/ci/journey-shard\\.sh$',
      'apps/customer/tests/real-app/(?!.*\\.pw\\.mjs$)',
      '\\.github/(workflows/real-app-journeys\\.yml$|actions/)',
      'packages/(config|db|events|service-kit)/src/',
      'crates/service-kit/',
      app('(main\\.tsx|app/App\\.tsx|shared/api\\.ts|data/fetchers\\.ts)$'),
    ],
    journeys: ['J-cex-spot-01'],
  },
  {
    // Its walk builds every Docker image, so main doesn't repeat it after each merge (ON_CHANGE in journey-shards.mjs).
    flow: 'the test build in Docker',
    paths: ['Dockerfile$', '\\.dockerignore$', 'docker-compose[^/]*\\.yml$', 'tooling/scripts/local-test-compose-env\\.mjs$'],
    journeys: ['J-home-ia-11'],
  },
];

// Tests, words, styles and pictures: none of them can place an order or move money.
const QUIET =
  /\.(test|spec|compare|testkit|fixtures|test-util|golden|pw|config)\.|\/(harness|testing|tests|__tests__|fixtures)\/|copy\.tsx?$|\.(css|md|html)$/;
const real = (p) => p.startsWith('apps/customer/tests/real-app/') || !QUIET.test(p);
const RULES = CRITICAL.map(({ paths, ...rest }) => ({ ...rest, at: new RegExp(`^(${paths.join('|')})`, 'i') }));

// The flows a change can break, each with the first of its paths that says so.
export const flowsOf = (paths) =>
  RULES.flatMap(({ flow, journeys, at }) => {
    const path = paths.find((p) => real(p) && at.test(p));
    return path ? [{ flow, journeys, path }] : [];
  });
