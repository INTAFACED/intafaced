import { MOVES_MONEY, recordOf } from './money-calls.js';
import { createCapTracker } from './theo-allowlist.js';

const APP_SRC = /(?:^|\/)apps\/customer\/src\//u;
const ADAPTERS = /\/customer\/src\/actions\/adapters\//u;
const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|__fixtures__)\/)/u;

const MONEY_RECORDS = new Set(MOVES_MONEY.map(recordOf));

const WRITES = new Set(
  [
    'prepareWithdrawal createProtection cancelProtection prepareProtectionAgent revokeProtectionAgent breakeven moveTrigger',
    'createSpotOrder modifySpotOrder cancelSpotOrder prepareSpotAgent revokeSpotAgent',
    'placeOrder placeSplit cancelOrder createConditional cancelConditional setProtection setRiskStop setLeverage addMargin reduceMargin',
    'armCancelAllAfter cancelAllMarkets cancelAllSpot cancelBatch placeBatch placeIceberg positionClose',
    'convertAccept convertLimitPlace convertLimitCancel otcAccept otcSettle rfqAccept algoCreate algoAction copyAction',
  ].flatMap((names) => names.split(' ')),
);
const COMMON_WRITES = {
  account: 'submit',
  actions: 'resend',
  convert: 'accept limit submit',
  venue: 'prepare submit',
  api: 'place replace amend cancel cancelAll reverse close resend',
  trade: 'place replace amend cancel cancelAll reverse close resend',
  tradeApi: 'place replace amend cancel cancelAll reverse close resend',
};
const WRITES_OF = new Map(Object.entries(COMMON_WRITES).map(([receiver, names]) => [receiver, new Set(names.split(' '))]));
const BARE_WRITES = new Set(['useVenueActions', 'resendOrder']);
const KEY_BUILDER = 'keys';

const INTENTS = new Set(
  [
    'place_order place_orders cancel_order cancel_orders amend_order replace_order schedule_cancel update_leverage approve_builder_fee',
    'create_sub_account sub_account_transfer market_margin_transfer update_isolated_margin spot_perps_transfer set_account_mode',
    'set_position_mode move_position vault_transfer staking_transfer staking_delegate',
  ].flatMap((names) => names.split(' ')),
);

const MONEY_PATH = /(?:^|\/)(?:orders|positions|futures|venue)(?:[/?*]|$)/u;
const ASKS_ONLY = /\/(?:preview|calculator|what-if)(?:[/?]|$)/u;

const FIX =
  'ask for it with `useReview().ask(…)` (apps/customer/src/actions/review/host.tsx); after the person confirms, actions/send.ts sends it ' +
  'through an adapter in apps/customer/src/actions/adapters/, the one place that may hold this call';

const nameOf = (n) => (n?.type === 'Identifier' ? n.name : n?.type === 'MemberExpression' && !n.computed ? n.property.name : undefined);
const keyOf = (p) => (p.key?.type === 'Literal' ? p.key.value : p.computed ? undefined : p.key?.name);
const bare = (n) => (n?.type === 'TSAsExpression' || n?.type === 'TSSatisfiesExpression' ? bare(n.expression) : n);
const textOf = (n) =>
  n?.type === 'Literal' && typeof n.value === 'string'
    ? n.value
    : n?.type === 'TemplateLiteral'
      ? n.quasis.map((q) => q.value.cooked).join('*')
      : undefined;
const valueIn = (object, key) =>
  object?.type === 'ObjectExpression' ? bare(object.properties.find((p) => p.type === 'Property' && keyOf(p) === key)?.value) : undefined;

function sendIn(call) {
  const { callee } = call;
  if (callee.type === 'Identifier') return BARE_WRITES.has(callee.name) ? callee.name : undefined;
  const name = nameOf(callee);
  if (!name) return undefined;
  const receiver = nameOf(callee.object);
  if (name === 'rest') {
    const path = textOf(call.arguments[0]);
    const method = call.arguments.map((a) => valueIn(a, 'method')?.value).find(Boolean);
    if (!path || !method || method === 'GET' || !MONEY_PATH.test(path) || ASKS_ONLY.test(path)) return undefined;
    return `${method} ${path}`;
  }
  if (call.arguments.some((a) => valueIn(a, 'resend')?.value === true)) return `${receiver}.${name}(…, { resend: true })`;
  if (receiver === KEY_BUILDER) return undefined;
  return WRITES.has(name) || WRITES_OF.get(receiver)?.has(name) ? `${receiver}.${name}` : undefined;
}

const OLD_SENDS = 'legacy-send-outside-spine-allowlist.json';
const isOneSideOfAChange = (context) => {
  const tree = process.env.GARDEN_TREE;
  return Boolean(tree) && String(context.cwd) !== tree;
};

const noSendOutsideSpine = {
  meta: { type: 'problem', docs: { description: 'Money leaves the app through the one review, never past it.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!APP_SRC.test(file) || TEST_FILE.test(file) || ADAPTERS.test(file)) return {};
    const records = new Set(MONEY_RECORDS);
    const isOld = isOneSideOfAChange(context) ? () => false : createCapTracker(context, OLD_SENDS);
    const report = (node, what) => {
      if (!isOld()) context.report({ node, message: `\`${what}\` sends past the one review: ${FIX}` });
    };
    return {
      ImportSpecifier(node) {
        if (MONEY_RECORDS.has(node.imported.name)) records.add(node.local.name);
      },
      CallExpression(node) {
        const send = sendIn(node);
        if (send) report(node, send);
      },
      Identifier(node) {
        if (!records.has(node.name) || /^(?:Import|Export)|^(?:TSTypeQuery|TSQualifiedName)$/u.test(node.parent?.type)) return;
        if (node.parent?.type === 'MemberExpression' && node.parent.object === node) return;
        report(node, node.name);
      },
      ObjectExpression(node) {
        const kind = valueIn(node, 'kind')?.value;
        if (INTENTS.has(kind) || (kind === 'withdraw' && valueIn(node, 'withdrawalKey'))) report(node, `kind: '${kind}'`);
      },
    };
  },
};

export const sendOutsideSpineRules = { 'no-send-outside-spine': noSendOutsideSpine };
