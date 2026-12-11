export const PROFILES = Object.freeze({
  'launch-desk': Object.freeze([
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
    'quant',
    'academy',
    'customer',
    // The join host, https://join.intafaced.com, is the beta's invitation site (beta-front.mjs frontJoin; project-state decision PR #4539).
    'invitation',
  ]),
});

export function stackProfile(env = process.env) {
  const name = env.LOCAL_STACK_PROFILE;
  if (name === undefined || name === '' || name === 'all') return null;
  const on = PROFILES[name];
  if (!on) throw new Error(`LOCAL_STACK_PROFILE must be all or one of ${Object.keys(PROFILES).join(', ')}, not "${name}"`);
  return { name, on: new Set(on) };
}

export function profileOff(name, env = process.env) {
  const profile = stackProfile(env);
  return profile !== null && !profile.on.has(name) && PROFILED.has(name);
}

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

export function edgeUpstreamsOff(upstreams, env = process.env) {
  return Object.entries(upstreams)
    .filter(([, service]) => profileOff(service, env))
    .map(([key]) => key);
}
