export const PROFILES = Object.freeze({
  // The desk leaves tax and rail statements to the full stack (project-state decision PR #5314, project-state decision PR #5610).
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
    'test-wallet-provider',
    'support',
    'agents',
    'p2p',
    'quant',
    'customer',
    'invitation',
  ]),
  'phone-desk': Object.freeze(['ledger', 'identity', 'trade', 'ws', 'edge', 'customer']),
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
  'trade',
  'pay',
  'bank',
  'p2p',
  'support',
  'ops',
  'notify',
  'agents',
  'quant',
  'tax',
  'protocol',
  'indexer',
  'ws',
  'edge',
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
