// The second checker's own ten mistakes for #16487, written before reading which tests stay.
const T = 'tooling/scripts/';
const A = 'apps/customer/src/features/';
const c = '@intafaced/customer';
const m = (id, hurt, file, what, ...edits) => ({ id, hurt, file, what, edits });
const own = (id, file, what, ...edits) => ({ id, hurt: 'fault people met', pkg: c, file: A + file, what, edits });
export const scripts = [
  m('N01', 'beta down', T + 'local-stack-profile.mjs', 'the beta no longer starts the service that Freeze needs', [
    "    'quant',\n    'academy',",
    "    'academy',",
  ]),
  m('N02', 'beta down', T + 'local-test-chain.mjs', "the beta's TEST chain keeps its whole past and fills the memory", [
    "  return [...args, '--prune-history', String(n)];",
    '  return args;',
  ]),
  m('N03', 'broken version', T + 'build-scope.mjs', 'a build that failed counts as built', ["'--scope', ", '']),
  m('N04', 'fault people met', T + 'local-test-wallet-provider.mjs', 'the wallet reads every network at one node', [
    '(chainId !== undefined && Object.hasOwn(nodes, chainId) ? nodes[chainId] : rpc)',
    '(chainId === null ? nodes[chainId] : rpc)',
  ]),
  m('N05', 'permissions', T + 'local-test-founders.mjs', 'one founder can hold both founder seats', [
    'ready(a) && ready(b) && a.userId !== b.userId ?',
    'ready(a) && ready(b) ?',
  ]),
  m('N06', 'secret', 'tooling/infra/rehearsal-env.mjs', 'the key that seals the API keys is no longer made for the rehearsal', [
    "['API_KEY_SIGNING_ENC_KEY', 'IDENTITY_MAIL_GATEWAY_KEY']",
    "['IDENTITY_MAIL_GATEWAY_KEY']",
  ]),
];
export const app = [
  own(
    'N07',
    'coin/screen/CoinDesk.tsx',
    "a coin's page shows none of what a person with a made wallet holds",
    ['\n  useTradingAddress,\n', '\n  useOwner,\n'],
    ['const owner = useTradingAddress();', 'const owner = useOwner();'],
  ),
  own('N08', 'trade/venue-api.ts', "a person's account summary is read through the beta's one address again", [
    "ownRead('accountSummary', '/account-summary',",
    "read('/account-summary',",
  ]),
  own('N09', 'trade/screen/futures/desk-reads.tsx', "a new helper on the futures desk reads our own book's prices", [
    '\nexport function basisIn(',
    "\nexport const readOwnPrices = (api: { rest(p: string, s: unknown): unknown }, s: unknown) => api.rest('/tickers', s);\nexport const readOwnMarkets = (api: { rest(p: string, s: unknown): unknown }, s: unknown) => api.rest('/markets', s);\nexport function basisIn(",
  ]),
  own('N10', 'public/fees-math.ts', 'a fee paid after midnight in Bali is counted on the day before', [
    'const day = dayIn(fill.filledAt, zone);',
    'const day = new Date(fill.filledAt).toISOString().slice(0, 10);',
  ]),
];
export default scripts;
