/**
 * Which of the stack's processes a start runs. With `LOCAL_STACK_PROFILE` unset the stack runs everything, as main's
 * frozen-journey shards and builder stacks do. `LOCAL_STACK_PROFILE=launch-desk` runs only what the launch desk uses: the hosted beta
 * sets it (tooling/beta/beta-host.mjs), so a tester's path has fewer processes to fail and the shared box keeps the
 * memory. Every other service stays in the repo and in CI; on this stack it is off, its row in the health table reads
 * `off`, and edge answers its routes as not connected here (EDGE_UPSTREAMS_OFF), never as a network fault.
 *
 * The launch desk's list was read from what the beta's own rooms call (the edge log of the hosted beta, every route a
 * beta page asked for) and what those services call on the tester's path (each service's file in local-stack-services):
 * - sign-up, sign-in, verification and its TEST approval: identity, edge, customer, notify (codes and the inbox)
 * - Home and Money: bank (the TEST partner account), ops (Home's settings and the TEST valuation prices), pay and
 *   identity and bank (Home's work list), ledger (the invited tester's TEST grant posts there; rail-statements feeds
 *   its rail controls)
 * - the wallet and the futures desk: protocol (the person's wallet, its TEST provider test-wallet-provider), indexer
 *   (the wallet's history), trade (the venue door), ws (live prices), the TEST venue adapter on Hyperliquid's test network
 * - Help (the More room's Help tile, /support): support, so a stuck tester can ask for help; their request is filed as an
 *   issue by the beta's reports pass (tooling/beta/beta-reports.mjs, #11218). Support calls identity, bank, trade and pay.
 * - Profit and loss (Money's menu, /money/pnl): tax, the lot book and the costs it is missing (#11940). Tax calls ledger,
 *   bank and trade.
 * - Agents (More's Agents tile, /agents, /agents/new, /agents/:agentId; Home's Agent rail): agents, running the mock
 *   engine with no outside vendor (#10790, #12371). Agents calls ledger, identity, support, trade, pay and bank.
 * - Person-to-person contract escrow (Pay's P2P door, /p2p and /uc/order): p2p, running custody off so only contract
 *   escrow is open (#10830, #12371). P2P calls ledger, identity and protocol.
 *
 * `LOCAL_STACK_PROFILE=launch-journeys` is what the launch-desk journeys (Order 1, launch-custody.mjs) use: the launch
 * desk, the founder console that runs it (admin, and team-tls, the Customer app's Team link to it: the ops console's
 * journeys J-ops-console-02, -07, -27 and -28 open it), quant (J-wallet-13's Freeze revokes the person's agent
 * permissions there) and mining-pool (J-more-catalogue-05's pool rooms). Each Real-app journeys shard of launch-desk
 * journeys starts with it (tooling/ci/journey-shard.sh profile, project-state#4083 item 2), so CI proves them on the
 * processes launch runs, not on every frozen service as well; a launch journey that comes to need another fails there.
 * Read from a run of every launch-desk file on it against the whole stack (intafaced#13658). The beta's testers have
 * no console.
 */
const LAUNCH_DESK = Object.freeze([
  'ledger',
  'identity',
  'trade',
  'pay',
  'bank',
  'ops',
  'notify',
  'protocol',
  'indexer',
  'ws',
  'edge',
  'rail-statements',
  'test-wallet-provider',
  'support',
  'tax',
  'agents',
  'p2p',
  'customer',
]);
export const PROFILES = Object.freeze({
  'launch-desk': LAUNCH_DESK,
  'launch-journeys': Object.freeze([...LAUNCH_DESK, 'admin', 'team-tls', 'quant', 'mining-pool']),
});

/** The profile `env` names, or null for the whole stack. An unknown name throws, naming the ones there are. */
export function stackProfile(env = process.env) {
  const name = env.LOCAL_STACK_PROFILE;
  if (name === undefined || name === '' || name === 'all') return null;
  const on = PROFILES[name];
  if (!on) throw new Error(`LOCAL_STACK_PROFILE must be all or one of ${Object.keys(PROFILES).join(', ')}, not "${name}"`);
  return { name, on: new Set(on) };
}

/** Whether the profile leaves the process `name` off. Processes no profile names (nats, the chain, the venue) stay on. */
export function profileOff(name, env = process.env) {
  const profile = stackProfile(env);
  return profile !== null && !profile.on.has(name) && PROFILED.has(name);
}

/** The processes a profile may leave off: the stack's services and its sites. */
const PROFILED = new Set([
  'ledger',
  'identity',
  'matching',
  'trade',
  'pay',
  'bank',
  'token',
  'p2p',
  'academy',
  'support',
  'ops',
  'market',
  'notify',
  'agents',
  'blueprint',
  'quant',
  'execution',
  'tax',
  'mining-pool',
  'protocol',
  'indexer',
  'dex',
  'campaigns',
  'ws',
  'fix',
  'edge',
  'video-store',
  'rail-statements',
  'test-wallet-provider',
  'customer',
  'invitation',
  'apex',
  'admin',
  'team-tls',
]);

/** The edge upstream env vars whose service the profile leaves off: edge answers them as not connected here. */
export function edgeUpstreamsOff(upstreams, env = process.env) {
  return Object.entries(upstreams)
    .filter(([, service]) => profileOff(service, env))
    .map(([key]) => key);
}
