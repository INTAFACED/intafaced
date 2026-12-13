#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');

const LAUNCH_NAMED_IDS = [
  'J-derivatives-32',
  'J-derivatives-33',
  'J-portfolio-18',
  'J-portfolio-19',
  'J-derivatives-35',
  'J-derivatives-34',
  'J-charts-desk-21',
  'J-wallet-26',
  'J-charts-desk-20',
  'J-charts-desk-07',
  'J-charts-desk-12',
  'J-wallet-27',
];

export const BETA_36_SCREENS = [
  { id: 'home', blueprintRow: '/home', sampleUrl: '/home', area: 'home-and-navigation' },
  { id: 'money', blueprintRow: '/money', sampleUrl: '/money', area: 'money-and-portfolio' },
  { id: 'coin-btc', blueprintRow: '/coin/BTC', sampleUrl: '/coin/BTC', area: 'money-and-portfolio' },
  { id: 'coin-asset', blueprintRow: '/coin/:asset', sampleUrl: '/coin/ETH', area: 'money-and-portfolio' },
  { id: 'money-move', blueprintRow: '/money/move', sampleUrl: '/money/move', area: 'money-and-portfolio' },
  { id: 'uc-account', blueprintRow: '/uc/account', sampleUrl: '/uc/account', area: 'security-and-api-keys' },
  {
    id: 'search-overlay',
    blueprintRow: '(search overlay)',
    sampleUrl: '/trade',
    area: 'home-and-navigation',
    action: { kind: 'press', chord: 'Control+KeyK' },
  },
  { id: 'developers', blueprintRow: '/developers', sampleUrl: '/developers', area: 'developers-fees-and-support' },
  { id: 'fees', blueprintRow: '/fees', sampleUrl: '/fees', area: 'developers-fees-and-support' },
  { id: 'notifications', blueprintRow: '/notifications', sampleUrl: '/notifications', area: 'home-and-navigation' },
  {
    id: 'wayin-email',
    blueprintRow: '(the way-in sheet) Sign in to trade: email',
    sampleUrl: '/login',
    area: 'landing-and-auth',
    signedOut: true,
  },
  {
    id: 'wayin-code',
    blueprintRow: '(the way-in sheet) Sign in to trade: the mailed code',
    sampleUrl: '/login?step=code',
    area: 'landing-and-auth',
    signedOut: true,
  },
  {
    id: 'wayin-about',
    blueprintRow: '(the way-in sheet) Sign in to trade: about you',
    sampleUrl: '/login?step=about',
    area: 'landing-and-auth',
    signedOut: true,
  },
  {
    id: 'wayin-wallet',
    blueprintRow: '(the way-in sheet) Sign in to trade: your wallet',
    sampleUrl: '/login?step=wallet',
    area: 'landing-and-auth',
    signedOut: true,
  },
  { id: 'wayin-in', blueprintRow: "(the way-in sheet) You're in", sampleUrl: '/', area: 'landing-and-auth' },
  { id: 'find-pwd', blueprintRow: '/findPwd', sampleUrl: '/findPwd', area: 'landing-and-auth', signedOut: true },
  {
    id: 'state-bad-link',
    blueprintRow: "(state) This link doesn't work",
    sampleUrl: '/completePasswordReset',
    area: 'landing-and-auth',
    signedOut: true,
  },
  { id: 'state-updating', blueprintRow: '(state) Updating the beta', sampleUrl: '/notice', area: 'developers-fees-and-support' },
  { id: 'state-not-found', blueprintRow: '(state) Not found', sampleUrl: '/not-found-verify-probe', area: 'home-and-navigation' },
  { id: 'trade-buy', blueprintRow: '/trade/buy', sampleUrl: '/trade/buy', area: 'trade-spot-and-markets' },
  { id: 'trade-convert', blueprintRow: '/trade/convert', sampleUrl: '/trade/convert', area: 'trade-spot-and-markets' },
  { id: 'agents', blueprintRow: '/agents', sampleUrl: '/agents', area: 'agents-learn-and-mining' },
  { id: 'agent-detail', blueprintRow: '/agents/:agentId', sampleUrl: '/agents/sample-agent', area: 'agents-learn-and-mining' },
  { id: 'uc-safe', blueprintRow: '/uc/safe', sampleUrl: '/uc/safe', area: 'security-and-api-keys' },
  { id: 'api-keys', blueprintRow: '/uc/safe/api-keys', sampleUrl: '/uc/safe/api-keys', area: 'security-and-api-keys' },
  { id: 'post-quantum', blueprintRow: '/uc/safe/post-quantum', sampleUrl: '/uc/safe/post-quantum', area: 'security-and-api-keys' },
  { id: 'verification', blueprintRow: '/verification', sampleUrl: '/verification', area: 'landing-and-auth' },
  { id: 'view', blueprintRow: '/view', sampleUrl: '/view', area: 'home-and-navigation' },
  { id: 'money-activity', blueprintRow: '/money/activity', sampleUrl: '/money/activity', area: 'money-and-portfolio' },
  { id: 'money-pnl', blueprintRow: '/money/pnl', sampleUrl: '/money/pnl', area: 'money-and-portfolio' },
  { id: 'wallet', blueprintRow: '/wallet', sampleUrl: '/wallet', area: 'wallet-and-p2p' },
  { id: 'p2p', blueprintRow: '/p2p', sampleUrl: '/p2p', area: 'wallet-and-p2p' },
  { id: 'help', blueprintRow: '/help', sampleUrl: '/help', area: 'developers-fees-and-support' },
  { id: 'helpdetail', blueprintRow: '/helpdetail', sampleUrl: '/helpdetail?id=kb-deposit-trading', area: 'developers-fees-and-support' },
  {
    id: 'support-ticket',
    blueprintRow: '/support/tickets/:ticketId',
    sampleUrl: '/support/tickets/sample-ticket',
    area: 'developers-fees-and-support',
  },
  { id: 'status', blueprintRow: '/status', sampleUrl: '/status', area: 'developers-fees-and-support' },
];

const FEATURE_AREAS = [
  {
    slug: 'landing-and-auth',
    title: 'Landing, Sign-In, Recovery, and Verification',
    summary: 'Public entry, sign-in, password reset, email confirmation, and identity verification.',
    routes: ['/', '/login', '/findPwd', '/completePasswordReset', '/confirm-email', '/verification'],
    modules: ['identity'],
    gotchas: [
      'Passkeys require http://localhost:<port> rather than 127.0.0.1 because WebAuthn binds to a hostname.',
      'Signing in against a stack without screening fixture returns edge.screening_unset (503); apply local-test-gates first.',
      'Self-frozen accounts refuse passkey and authenticator additions with a typed error.',
    ],
  },
  {
    slug: 'home-and-navigation',
    title: 'Home, Navigation Chrome, View Preferences, and Notifications',
    summary: 'Authenticated Home overview, More directory, View display settings, and in-app notification inbox.',
    routes: ['/home', '/more', '/view', '/notifications'],
    modules: ['home-ia', 'more-catalogue'],
    gotchas: [
      'Home connects the user wallet using the same wallet state as Trade; check both after connecting.',
      'Notifications uses the in-app inbox on local stacks; external email/push/SMS gateways are intentionally absent.',
      'Top bar finder chord (Cmd/Ctrl+K or /) searches only non-hidden beta rooms.',
    ],
  },
  {
    slug: 'trade-spot-and-markets',
    title: 'Spot Trading, Markets, Buy, Convert, and Screener',
    summary: 'Markets overview, spot trading desk, quick buy, convert, screener, analytics, journal, and market downloads.',
    routes: [
      '/trade',
      '/trade/spot/:pair',
      '/trade/buy',
      '/trade/convert',
      '/trade/screener',
      '/trade/markets/downloads',
      '/trade/analytics/:pair',
      '/trade/journal',
    ],
    modules: ['cex-spot'],
    gotchas: [
      'Sample concrete pair route for CDP driving: /trade/spot/BTC-USDT and /trade/analytics/BTC-USDT.',
      'Convert settles against house inventory on custodial stacks; with LEDGER_CUSTODY_LAYER=off, venue trading uses connected wallets.',
      'On mobile viewports (390x844), order ticket lives behind the Order tab button in perps/spot phone tabs.',
    ],
  },
  {
    slug: 'trade-futures-and-charts',
    title: 'Futures Desk, Charts Workbench, Orders, Positions, and Risk',
    summary: 'Perpetual futures desk, interactive charting workbench, open positions, orders list/detail, trading account, and risk rules.',
    routes: [
      '/trade/futures',
      '/charts/:symbol',
      '/trade/positions',
      '/trade/orders',
      '/trade/orders/:id',
      '/trade/account',
      '/trade/risk/rules',
    ],
    modules: ['derivatives', 'charts-desk'],
    gotchas: [
      'Sample concrete symbol route for CDP driving: /charts/BTC-PERP or /charts/BTC-USDT.',
      'Futures opens require open-interest limits configured (TEST_FUTURES_OI_LIMITS on local stacks); unset markets refuse cleanly.',
      'Verify chart canvas renders non-zero dimensions and price readouts never display NaN or undefined.',
    ],
  },
  {
    slug: 'money-and-portfolio',
    title: 'Money, Portfolio Activity, Asset Balances, PnL, and Bank Rooms',
    summary: 'Money overview, activity ledger, per-asset balance & coin pages, Move money sheet, PnL, and bank spaces/cards/ramps.',
    routes: [
      '/money',
      '/money/activity',
      '/money/activity/:id',
      '/money/balance/:asset',
      '/money/move',
      '/money/pnl',
      '/coin/:asset',
      '/account/investing',
      '/uc/assets',
      '/bank/spaces',
      '/bank/cards',
      '/bank/ramps/new',
    ],
    modules: ['bank', 'portfolio'],
    gotchas: [
      'Sample concrete asset routes for CDP driving: /coin/BTC and /money/balance/USDC.',
      'All monetary amounts on the wire are decimal strings; verify zero floating-point rounding artifacts in rendered balances.',
      '/account/investing and /money/move are beta-shown screens reachable directly by URL.',
    ],
  },
  {
    slug: 'wallet-and-p2p',
    title: 'Self-Custody Wallet, Embedded Wallet, Venue Bridge, and P2P',
    summary: 'Wallet management, embedded wallet, external send, venue connection, P2P marketplace, orders, and Pay developer room.',
    routes: ['/wallet', '/wallet/embedded', '/wallet/send', '/wallet/venue', '/p2p', '/uc/order', '/pay/developer'],
    modules: ['wallet', 'p2p'],
    gotchas: [
      'Chain-dependent wallet steps require anvil (TEST chain id 84532) running on the checkout stack.',
      'P2P offer caps are owner-unpublished by default; sealed instrument details require LOCAL_TEST_KMS=1.',
      'Wallet routes /wallet, /wallet/embedded, /wallet/send, and /wallet/venue are aliased into the unified wallet experience.',
    ],
  },
  {
    slug: 'security-and-api-keys',
    title: 'Account Security, API Keys, Post-Quantum, and Staff Access',
    summary:
      'User center account, security controls, API key creation/detail/revocation, compromised-account recovery, PQ keys, and staff access.',
    routes: [
      '/uc/account',
      '/uc/safe',
      '/uc/safe/api-keys',
      '/uc/safe/api-keys/new',
      '/uc/safe/api-keys/:keyId',
      '/uc/safe/compromised',
      '/uc/safe/post-quantum',
      '/uc/safe/staff-access',
    ],
    modules: ['developer'],
    gotchas: [
      'Revoking an API key must take effect immediately on subsequent authenticated calls.',
      'Security mutations require fresh step-up authentication; never bypass or weaken step-up challenges.',
      'Post-quantum room exercises @noble/post-quantum key flows.',
    ],
  },
  {
    slug: 'agents-learn-and-mining',
    title: 'Agents, Academy Learn, and Mining Pool',
    summary: 'AI agent directory/creation/connection, Academy courses & lessons, and mining pool workers, rewards, and status.',
    routes: [
      '/agents',
      '/agents/new',
      '/agents/connect',
      '/agents/:agentId',
      '/learn',
      '/academy/:slug',
      '/mining',
      '/mining/workers',
      '/mining/rewards',
      '/mining/status',
    ],
    modules: ['agents'],
    gotchas: [
      'Mining pool TEST miner port 3999 is shared across slots; run mining steps only when doctor shows no other live slots.',
      'Agents run with AGENTS_PROVIDER=mock on local test stacks; Academy video storage is absent locally.',
      '/learn and /academy/:slug are beta-shown even when no single journey opens them by direct URL.',
    ],
  },
  {
    slug: 'developers-fees-and-support',
    title: 'Developers Docs, Fees, Help Center, Status, and Support Tickets',
    summary: 'Public developer portal, fee tiers, help articles, system status, notices, guest support, and authenticated support tickets.',
    routes: [
      '/developers',
      '/developers/:section',
      '/developers/changelog',
      '/developers/errors/auth',
      '/developers/hosts',
      '/developers/idempotency',
      '/developers/permissions',
      '/developers/status',
      '/fees',
      '/fees/my-tier',
      '/help',
      '/helpdetail',
      '/help/mule-policy',
      '/help/official-channels',
      '/notice',
      '/status',
      '/support',
      '/support/new',
      '/support/tickets',
      '/support/tickets/:ticketId',
      '/support/guest/request',
      '/support/guest/verify',
    ],
    modules: ['support-public', 'ops-console'],
    gotchas: [
      'Sample concrete detail routes: /helpdetail?id=kb-deposit-trading and /developers/auth.',
      'Public docs/status/fees pages must render honestly with zero uncaught errors even when signed out.',
      'Ops-console journeys touch apps/admin (founder console on slot admin port) alongside customer surfaces.',
    ],
  },
];

function parseRooms(roomsDir) {
  const map = new Map();
  for (const file of fs.readdirSync(roomsDir).sort()) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts') || file === 'room.ts') continue;
    const src = fs.readFileSync(path.join(roomsDir, file), 'utf8');
    for (const m of src.matchAll(/\{\s*([^{}]*path:\s*'([^']+)'[^{}]*)\}/gs)) {
      const body = m[1];
      const route = m[2];
      const get = (key) => new RegExp(`\\b${key}:\\s*'([^']+)'`).exec(body)?.[1] ?? null;
      map.set(route, {
        path: route,
        title: get('title') ?? route,
        description: get('description') ?? '',
        door: get('door'),
        area: get('area') ?? file.replace(/\.ts$/, ''),
        screen: get('screen'),
        alias: get('alias'),
        sourceFile: `apps/customer/src/app/rooms/${file}`,
      });
    }
  }
  return map;
}

function scanJourneyTests(realAppDir) {
  const byJourney = new Map();
  if (!fs.existsSync(realAppDir)) return byJourney;
  const files = fs
    .readdirSync(realAppDir)
    .filter((f) => f.endsWith('.pw.mjs'))
    .sort();
  for (const file of files) {
    const rel = `apps/customer/tests/real-app/${file}`;
    const src = fs.readFileSync(path.join(realAppDir, file), 'utf8');
    const jConst = /^const J = ['"`](J-[a-z0-9-]+-\d+)['"`];?/m.exec(src)?.[1] ?? null;
    const locators = new Set();
    for (const m of src.matchAll(/getByRole\(\s*['"`]([^'"`]+)['"`](?:\s*,\s*\{\s*name:\s*(['"`/][^,}\n]+))?/g)) {
      locators.add(`role=${m[1]}${m[2] ? ` name=${m[2].trim()}` : ''}`);
    }
    for (const m of src.matchAll(/getByTestId\(\s*['"`]([^'"`]+)['"`]\s*\)/g)) {
      locators.add(`data-testid="${m[1]}"`);
    }
    for (const m of src.matchAll(/getByLabel\(\s*(['"`/][^)\n]+)/g)) {
      locators.add(`label=${m[1].trim()}`);
    }
    const gotoPaths = [...new Set([...src.matchAll(/\.goto\(\s*['"`](\/[^'"`?]*)/g)].map((m) => m[1]))];
    const stepMatches = [...src.matchAll(/\btest(?:\.(?:only|skip|fixme|fail|slow))?\(\s*(`|'|")((?:\\[\s\S]|(?!\1)[^\\])*)\1/g)];
    for (const m of stepMatches) {
      const title = m[2]
        .replace(/\$\{J\}/g, jConst ?? '${J}')
        .replace(/\s+/g, ' ')
        .trim();
      const parsed = /^(J-[a-z0-9-]+-\d+)\s+#(\d+)\b\s*:?\s*(.*)$/s.exec(title);
      if (!parsed) continue;
      const [, jId, stepNum, words] = parsed;
      if (!byJourney.has(jId)) {
        byJourney.set(jId, { files: new Set(), steps: new Map(), locators: new Set(), paths: new Set() });
      }
      const rec = byJourney.get(jId);
      rec.files.add(rel);
      rec.steps.set(Number(stepNum), words.trim());
      for (const l of locators) rec.locators.add(l);
      for (const p of gotoPaths) rec.paths.add(p);
    }
  }
  return byJourney;
}

function sampleRoute(route) {
  return route
    .replace(':pair', 'BTC-USDT')
    .replace(':symbol', 'BTC-PERP')
    .replace(':asset', 'BTC')
    .replace(':slug', 'getting-started')
    .replace(':section', 'auth')
    .replace(':agentId', 'sample-agent')
    .replace(':ticketId', 'sample-ticket')
    .replace(':keyId', 'sample-key')
    .replace(':id', 'sample-id');
}

export function buildFeatureMapData(repoRoot = REPO_ROOT) {
  const beta = JSON.parse(fs.readFileSync(path.join(repoRoot, 'apps/customer/src/app/beta-screens.json'), 'utf8'));
  const journeys = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/roadmap/journeys.json'), 'utf8'));
  const roomMap = parseRooms(path.join(repoRoot, 'apps/customer/src/app/rooms'));
  const testIndex = scanJourneyTests(path.join(repoRoot, 'apps/customer/tests/real-app'));

  const launchNamedSet = new Set(LAUNCH_NAMED_IDS);
  const launchJourneys = journeys.filter((j) => j.order === 1 || launchNamedSet.has(j.id));
  const betaRoutes = [...beta.rooms];

  const mappedRoutes = new Set(FEATURE_AREAS.flatMap((a) => a.routes));
  const unmappedRoutes = betaRoutes.filter((r) => !mappedRoutes.has(r));
  if (unmappedRoutes.length > 0) {
    throw new Error(`Unmapped beta routes: ${unmappedRoutes.join(', ')}`);
  }

  const areaByModule = new Map();
  for (const area of FEATURE_AREAS) {
    for (const mod of area.modules) areaByModule.set(mod, area.slug);
  }
  const unmappedJourneys = launchJourneys.filter((j) => !areaByModule.has(j.module));
  if (unmappedJourneys.length > 0) {
    throw new Error(`Unmapped launch journey modules: ${[...new Set(unmappedJourneys.map((j) => j.module))].join(', ')}`);
  }

  const areas = FEATURE_AREAS.map((area) => {
    const routes = area.routes.map((route) => {
      const meta = roomMap.get(route) ?? { path: route, title: route, description: '', door: null, area: area.slug, alias: null };
      return { ...meta, sampleUrl: sampleRoute(route) };
    });
    const areaJourneys = launchJourneys
      .filter((j) => area.modules.includes(j.module))
      .map((j) => {
        const t = testIndex.get(j.id);
        return {
          id: j.id,
          title: j.title,
          module: j.module,
          persona: j.persona,
          order: j.order,
          stepCount: j.steps.length,
          testFiles: t ? [...t.files].sort() : [],
          locators: t ? [...t.locators].slice(0, 12) : [],
          paths: t ? [...t.paths].sort() : [],
          provenSteps: t ? t.steps.size : 0,
        };
      });
    return { ...area, routes, journeys: areaJourneys };
  });

  return { betaRoutes, betaScreens36: BETA_36_SCREENS, launchJourneys, areas };
}

function renderAreaMarkdown(area) {
  const lines = [`# ${area.title}`, '', area.summary, ''];

  lines.push('## Sub-features', '');
  lines.push('### Beta screens in this area', '');
  for (const r of area.routes) {
    const suffix = r.alias ? ` (alias -> \`${r.alias}\`)` : r.description ? ` — ${r.description}` : '';
    lines.push(`- \`${r.path}\` (**${r.title}**)${suffix}`);
  }
  lines.push('', '### Launch journeys covered', '');
  for (const j of area.journeys) {
    const files = j.testFiles.length ? ` — tests: ${j.testFiles.map((f) => `\`${f}\``).join(', ')}` : '';
    lines.push(`- **${j.id}**: ${j.title} (${j.stepCount} steps, ${j.provenSteps} automated${files})`);
  }

  lines.push('', '## How to get to it (user POV)', '');
  for (const r of area.routes) {
    const nav = r.door
      ? `Open **${r.door}** > **${r.title}** or navigate to \`${r.sampleUrl}\`.`
      : `Navigate directly to \`${r.sampleUrl}\`.`;
    lines.push(`- **${r.title}** (\`${r.path}\`): ${nav}`);
  }

  lines.push('', '## Driving it with control-intafaced', '');
  const primaryRoute = area.routes[0]?.sampleUrl ?? '/';
  lines.push('```bash');
  lines.push(`node tooling/verify/control-intafaced.mjs --checkout launch --serve`);
  lines.push(`node tooling/verify/control-intafaced.mjs --checkout doctor`);
  lines.push(`node tooling/verify/control-intafaced.mjs --checkout navigate "${primaryRoute}"`);
  lines.push(`node tooling/verify/control-intafaced.mjs --checkout snapshot`);
  lines.push(`node tooling/verify/control-intafaced.mjs --checkout screenshot`);
  lines.push(`node tooling/verify/control-intafaced.mjs --checkout network-summary`);
  lines.push(`node tooling/verify/control-intafaced.mjs --checkout console --errors-only`);
  lines.push(`node tooling/verify/control-intafaced.mjs --checkout cleanup`);
  lines.push('```', '');

  const uniqueLocators = [...new Set(area.journeys.flatMap((j) => j.locators))].slice(0, 18);
  if (uniqueLocators.length > 0) {
    lines.push('Observed accessible locators from real-app journey tests:', '');
    for (const loc of uniqueLocators) lines.push(`- \`${loc}\``);
    lines.push('');
  }
  lines.push('What proves it works:', '');
  lines.push('- `doctor` reports `worth driving` with a fresh customer bundle and isolated checkout CDP port.');
  lines.push('- `snapshot` contains the screen heading and interactive controls with accessible names (no blank shell).');
  lines.push('- `console --errors-only` shows zero uncaught exceptions or React render crashes.');
  lines.push('- `screenshot` is preserved under `.verify/proofs/` after `cleanup`.');

  lines.push('', '## Gotchas', '');
  for (const g of area.gotchas) lines.push(`- ${g}`);
  lines.push('');
  return lines.join('\n');
}

function renderMultiSurfaceMarkdown() {
  return `# Multi-surface journeys

Cross-screen workflows that span authentication, navigation chrome, wallets, trading desks, and account security.

## Sub-features

- **Isolated worktree verification**: Parallel worktrees derive distinct CDP ports (\`9300..10199\`) and user-data-dirs so up to 10+ builders drive live browsers simultaneously without colliding on port \`9222\`.
- **Sign-in to Desk to Activity**: \`/login\` -> \`/home\` -> \`/trade/spot/BTC-USDT\` -> \`/trade/orders\` -> \`/money/activity\`.
- **Wallet Connect Parity**: Connecting a wallet on \`/wallet\` or \`/home\` reflects identically on \`/trade\` and \`/trade/futures\`.
- **Security Step-Up & Revocation**: Creating and revoking an API key on \`/uc/safe/api-keys\` invalidates active credentials immediately.
- **Responsive Viewport Sweep**: Every primary screen verified at desktop (\`1440x900\`) and mobile (\`390x844\`) with zero horizontal overflow.

## How to get to it (user POV)

Start at \`/\` or \`/login\`, move through the top bar doors (\`Home\`, \`Trade\`, \`Money\`, \`More\`) or press \`Cmd/Ctrl+K\` to open the room finder, then verify state persistence across reload and route switches.

## Driving it with control-intafaced

\`\`\`bash
node tooling/verify/control-intafaced.mjs --checkout launch --serve --viewport 1440x900
node tooling/verify/control-intafaced.mjs --checkout doctor
for route in / /trade /trade/spot/BTC-USDT /trade/futures /money /wallet /fees /developers /status; do
  node tooling/verify/control-intafaced.mjs --checkout navigate "$route"
  node tooling/verify/control-intafaced.mjs --checkout wait-settle
done
node tooling/verify/control-intafaced.mjs --checkout network-summary
node tooling/verify/control-intafaced.mjs --checkout console --errors-only
node tooling/verify/control-intafaced.mjs --checkout perf-metrics
node tooling/verify/control-intafaced.mjs --checkout cleanup
\`\`\`

## Gotchas

- Never run connect/launch commands without \`--checkout\` from a git worktree: the CLI refuses to collide with main's CDP port \`9222\`.
- Always verify side effects via backend APIs or stack state when driving full-stack journeys; static \`--serve\` answers every /api and /ws call with 503, so \`verify-screens\` refuses it and drives only this checkout's own stack (\`pnpm local:stack\`), signed in as a new funded TEST person.
- Local verification catches UI regressions in seconds before push; CI's Real-app journeys on the PR head remains the merge proof.
`;
}

function renderReadme(data) {
  const totalRoutes = data.betaRoutes.length;
  const totalJourneys = data.launchJourneys.length;
  return [
    '# INTAFACED Living Feature Map',
    '',
    `Covers all ${data.betaScreens36.length} blueprint beta screens, ${totalRoutes} beta routes (\`apps/customer/src/app/beta-screens.json\`), and ${totalJourneys} launch journeys (\`docs/roadmap/journeys.json\`).`,
    'Canonical structured inventory lives in `feature-map.json`; run `pnpm verify:map` to render all 10 4-H2 markdown area files locally.',
    '',
    'Areas: ' +
      data.areas.map((a) => `\`${a.slug}.md\` (${a.routes.length}/${a.journeys.length})`).join(', ') +
      ', `multi-surface-journeys.md`.',
    'Rules: pass `--checkout` from git worktrees, run `doctor` first, wait with `wait-settle`, keep proofs in `.verify/proofs/`.',
    '',
  ].join('\n');
}

function serializeFeatureMap(data) {
  return {
    betaScreenCount: data.betaScreens36.length,
    betaRouteCount: data.betaRoutes.length,
    launchJourneyCount: data.launchJourneys.length,
    betaScreens36: data.betaScreens36,
    featureFiles: [...data.areas.map((a) => `${a.slug}.md`), 'multi-surface-journeys.md'],
    areas: data.areas.map((a) => ({
      slug: a.slug,
      title: a.title,
      summary: a.summary,
      routes: a.routes.map((r) => ({ path: r.path, title: r.title, sampleUrl: r.sampleUrl, door: r.door, alias: r.alias })),
      journeys: a.journeys.map((j) => ({
        id: j.id,
        title: j.title,
        module: j.module,
        stepCount: j.stepCount,
        provenSteps: j.provenSteps,
        testFiles: j.testFiles,
        locators: j.locators,
      })),
      gotchas: a.gotchas,
    })),
  };
}

export function checkFeatureMap(repoRoot = REPO_ROOT, featuresDir = path.join(repoRoot, 'tooling', 'verify', 'features')) {
  const data = buildFeatureMapData(repoRoot);
  const expected = serializeFeatureMap(data);
  const drifts = [];
  const jsonPath = path.join(featuresDir, 'feature-map.json');
  const readmePath = path.join(featuresDir, 'README.md');
  if (!fs.existsSync(jsonPath)) {
    drifts.push('tooling/verify/features/feature-map.json is missing');
  } else {
    const tracked = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (tracked.betaRouteCount !== expected.betaRouteCount) {
      drifts.push(`betaRouteCount drifted: tracked ${tracked.betaRouteCount}, expected ${expected.betaRouteCount}`);
    }
    if (tracked.launchJourneyCount !== expected.launchJourneyCount) {
      drifts.push(`launchJourneyCount drifted: tracked ${tracked.launchJourneyCount}, expected ${expected.launchJourneyCount}`);
    }
    const bySlug = new Map((tracked.areas ?? []).map((a) => [a.slug, a]));
    for (const area of expected.areas) {
      const got = bySlug.get(area.slug);
      if (!got) {
        drifts.push(`area ${area.slug} missing from feature-map.json`);
        continue;
      }
      if (JSON.stringify(got.routes) !== JSON.stringify(area.routes)) {
        drifts.push(`area ${area.slug} routes metadata drifted from apps/customer/src/app/rooms/`);
      }
      const structuralJourneys = (js) => (js ?? []).map(({ id, title, module, stepCount }) => ({ id, title, module, stepCount }));
      if (JSON.stringify(structuralJourneys(got.journeys)) !== JSON.stringify(structuralJourneys(area.journeys))) {
        drifts.push(`area ${area.slug} launch journeys drifted from docs/roadmap/journeys.json`);
      }
    }
  }
  const expectedReadme = renderReadme(data);
  const trackedReadme = fs.existsSync(readmePath) ? fs.readFileSync(readmePath, 'utf8') : null;
  if (trackedReadme !== expectedReadme) {
    drifts.push('tooling/verify/features/README.md drifted from current beta route / launch journey counts');
  }
  return { ok: drifts.length === 0, drifts, betaRouteCount: expected.betaRouteCount, launchJourneyCount: expected.launchJourneyCount };
}

export function writeFeatureMap(repoRoot = REPO_ROOT, outDir = path.join(repoRoot, 'tooling', 'verify', 'features')) {
  const data = buildFeatureMapData(repoRoot);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'README.md'), renderReadme(data), 'utf8');
  for (const area of data.areas) {
    fs.writeFileSync(path.join(outDir, `${area.slug}.md`), renderAreaMarkdown(area), 'utf8');
  }
  fs.writeFileSync(path.join(outDir, 'multi-surface-journeys.md'), renderMultiSurfaceMarkdown(), 'utf8');
  const featureMap = serializeFeatureMap(data);
  fs.writeFileSync(path.join(outDir, 'feature-map.json'), `${JSON.stringify(featureMap, null, 2)}\n`, 'utf8');
  return featureMap;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  if (process.argv.includes('--check')) {
    const res = checkFeatureMap(REPO_ROOT);
    if (!res.ok) {
      process.stderr.write(`verify:map --check FAILED (${res.drifts.length} drift(s)):\n`);
      for (const d of res.drifts) process.stderr.write(`  - ${d}\n`);
      process.stderr.write('Fix: run `pnpm verify:map` and commit tooling/verify/features/feature-map.json and README.md\n');
      process.exit(1);
    }
    process.stdout.write(
      `verify:map --check PASS: ${res.betaRouteCount} beta routes and ${res.launchJourneyCount} launch journeys in sync.\n`,
    );
  } else {
    const coverage = writeFeatureMap(REPO_ROOT);
    process.stdout.write(
      `verify:map wrote ${coverage.featureFiles.length} feature files covering ${coverage.betaRouteCount} beta routes and ${coverage.launchJourneyCount} launch journeys.\n`,
    );
  }
}
