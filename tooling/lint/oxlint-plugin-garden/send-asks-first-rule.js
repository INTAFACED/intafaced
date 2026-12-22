import { ANY_TEST_FILE, createCapTracker } from './theo-allowlist.js';

const TRADE = /(?:^|\/)apps\/customer\/src\/features\/trade\//u;
const REVIEW_HOOK = /^use(?:[A-Z]\w*)?(?:Review|OrderDrop)$/u;
const OLD_SENDS = 'legacy-send-without-review-allowlist.json';

const VENUE_INTENTS = new Set([
  'place_order',
  'place_orders',
  'cancel_order',
  'cancel_orders',
  'amend_order',
  'replace_order',
  'schedule_cancel',
  'update_leverage',
  'approve_builder_fee',
  'withdraw',
  'create_sub_account',
  'sub_account_transfer',
  'market_margin_transfer',
  'update_isolated_margin',
  'spot_perps_transfer',
  'set_account_mode',
  'set_position_mode',
  'move_position',
  'vault_transfer',
  'staking_transfer',
  'staking_delegate',
]);
const VENUE_WRITES = new Set([
  'createProtection',
  'cancelProtection',
  'moveTrigger',
  'breakeven',
  'createSpotOrder',
  'modifySpotOrder',
  'cancelSpotOrder',
]);

const FIX =
  'open the one review first with `useSendReview` (features/trade/venue/use-send-review.ts), or a review hook the desk already has ' +
  '(useDropReview, useLeverageReview), and send from its `send`, so nothing leaves before Confirm and a second press sends nothing; ' +
  'cancelling one order goes through `useOrderDrop`, which sends an ordinary one at once and asks first for a stop or target';

const nameOf = (n) => (n?.type === 'Identifier' ? n.name : n?.type === 'MemberExpression' && !n.computed ? n.property.name : undefined);
const keyOf = (p) => (p.key?.type === 'Literal' ? p.key.value : p.computed ? undefined : p.key?.name);
const bare = (n) => (n?.type === 'TSAsExpression' || n?.type === 'TSSatisfiesExpression' ? bare(n.expression) : n);
const intentOf = (object) => {
  const kind = bare(object.properties.find((p) => p.type === 'Property' && keyOf(p) === 'kind')?.value);
  return kind?.type === 'Literal' && VENUE_INTENTS.has(kind.value) ? kind.value : null;
};

const noSendWithoutReview = {
  meta: { type: 'problem', docs: { description: 'On a trading screen, what is sent to the venue opens the one review first.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!TRADE.test(file) || ANY_TEST_FILE.test(file)) return {};
    const judgesAChange = Boolean(process.env.GARDEN_TREE) && String(context.cwd) !== process.env.GARDEN_TREE;
    const isOld = judgesAChange ? () => false : createCapTracker(context, OLD_SENDS);
    const sends = [];
    let reviews = false;
    return {
      CallExpression(node) {
        const name = nameOf(node.callee);
        if (name && REVIEW_HOOK.test(name)) reviews = true;
        if (node.callee.type === 'MemberExpression' && VENUE_WRITES.has(name)) sends.push([node, name]);
      },
      ObjectExpression(node) {
        const intent = intentOf(node);
        if (intent) sends.push([node, intent]);
      },
      'Program:exit'() {
        if (reviews) return;
        for (const [node, what] of sends)
          if (!isOld()) context.report({ node, message: `\`${what}\` goes to the venue from a file that opens no review: ${FIX}` });
      },
    };
  },
};

export const sendAsksFirstRules = { 'no-send-without-review': noSendWithoutReview };
