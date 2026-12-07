// garden/no-box-own-read: a person's own venue read leaves from their browser, never from the box. The test network
// limits each IP by the weight of its reads a minute, and every read through svc-trade's door leaves from the box's one
// IP: one trading tester spent 1,479 of its 1,200 a minute, and each patch since moved one read (INTAFACED/intafaced#11041).
// The customer app reads one person's account at the venue through `ownRead` in features/trade/venue-api.ts, which
// reads from the browser (venue/wallet-reads.ts) on the live test network and through the door otherwise. Flagged: in the
// customer app, a door read that names an `owner` (`read('/path', …, { owner })` in venue-api.ts, or
// `api.rest('/venue/…', …)` anywhere) whose path is not in STAY_ON_THE_BOX, the door reads that must stay there.
const APP = /\/apps\/customer\/src\//u;
const VENUE_API = /\/apps\/customer\/src\/features\/trade\/venue-api\.ts$/u;
const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;

/** The door reads naming an owner that stay on the box, and why. A line goes when its read moves to `ownRead`. */
const STAY_ON_THE_BOX = {
  '/orders': "the door's own record of the orders it kept",
  '/orders/record': "the door's own record of one order's amendments and our builder fee",
  '/builder-fees': "the ledger's record of our builder fee on each fill",
  '/protections': "the door's own protections and engine stops",
  '/protection-agent': "the door's own record of the protection agent",
  '/spot-orders': "the door's own conditional spot orders",
  '/spot-agent': "the door's own record of the spot agent",
  '/scheduled-cancel': 'read with the scheduled cancels the door signed for the person, which only the door holds',
  '/builder-fee-approval': 'read against our builder address, which only the door names (blank until published)',
  '/markets/:param/venues': "the door's own routing across venues for this person",
  '/deposits': 'the test network venue offers no deposit list (not_offered): nothing is read at the venue',
  '/deposit-routes': "the venue's published deposit routes: the door reads no account for them",
  '/withdrawal-terms': "the venue's published withdrawal terms: the door reads no account for them",
  '/balances': "the wallet page (features/protocol) cannot import the trade feature's `ownRead`: not moved yet",
  '/convert/history': 'not read by the browser reader yet',
  '/sub-accounts': 'not read by the browser reader yet (venue.ts, not reads.ts)',
  '/arrivals': 'not read by the browser reader yet (venue.ts, not reads.ts)',
  '/leverage-change': 'not read by the browser reader yet (venue.ts, not reads.ts)',
  '/position-mode': 'not read by the browser reader yet (venue.ts, not reads.ts)',
  '/liquidation': 'not read by the browser reader yet (venue.ts, not reads.ts)',
  '/liquidations': 'not read by the browser reader yet (venue.ts, not reads.ts)',
  '/deleverages': 'not read by the browser reader yet (venue.ts, not reads.ts)',
  '/vault-holdings': 'not read by the browser reader yet (venue.ts, not reads.ts)',
  '/staking-account': 'not read by the browser reader yet (venue.ts, not reads.ts)',
  '/market-margin': 'not read by the browser reader yet (venue.ts, not reads.ts)',
  '/settlements': 'not read by the browser reader yet (venue.ts, not reads.ts)',
  '/withdrawals':
    "the door's own record of the withdrawals it signed for the person (the venue keeps no list); each is then read at the venue as /withdrawals/:param is (#13660)",
  '/withdrawals/:param': 'not read by the browser reader yet (venue.ts, not reads.ts)',
};

const FIX =
  "a person's own venue read goes from their browser, not the box's one venue address: read it through `ownRead` in " +
  'apps/customer/src/features/trade/venue-api.ts, with its read in features/trade/venue/wallet-reads.ts (`WalletRead`); ' +
  "only a read of the door's own record stays on the box, named with why in STAY_ON_THE_BOX " +
  '(tooling/lint/oxlint-plugin-garden/box-own-read-rule.js)';

/** The path a string or template names, each `${…}` as `:param`; null for anything else. */
function pathOf(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral') return node.quasis.map((q) => q.value.cooked ?? '').join(':param');
  return null;
}

const keyOf = (p) => (p.type === 'Property' && !p.computed ? (p.key?.name ?? p.key?.value) : undefined);
/** True when an object argument names `owner`, as a key or a shorthand, itself or in its `query` (`api.rest`'s options). */
const namesOwner = (arg) =>
  arg?.type === 'ObjectExpression' && arg.properties.some((p) => keyOf(p) === 'owner' || (keyOf(p) === 'query' && namesOwner(p.value)));

const noBoxOwnRead = {
  meta: { type: 'problem', docs: { description: "A person's own venue read leaves from their browser (ownRead), not the box." } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!APP.test(file) || TEST_FILE.test(file)) return {};
    const inVenueApi = VENUE_API.test(file);
    return {
      CallExpression(node) {
        const callee = node.callee;
        const isRead = inVenueApi && callee?.type === 'Identifier' && callee.name === 'read';
        const isRest = callee?.type === 'MemberExpression' && !callee.computed && callee.property?.name === 'rest';
        if (!isRead && !isRest) return;
        const raw = pathOf(node.arguments[0]);
        if (raw === null) return;
        if (isRest && !raw.startsWith('/venue/')) return;
        const path = isRest ? raw.slice('/venue'.length) : raw;
        if (!node.arguments.slice(1).some(namesOwner)) return;
        if (Object.hasOwn(STAY_ON_THE_BOX, path)) return;
        context.report({ node, message: `\`${path}\` names an owner through the door: ${FIX}` });
      },
    };
  },
};

export const boxOwnReadRules = { 'no-box-own-read': noBoxOwnRead };
