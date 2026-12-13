const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;
const SERVICE_SRC = /(^|\/)services\/[^/]+\/src\//u;
const ORDER_DOOR = 'services/svc-trade/src/spot/trade-service/hold-release.ts';
const DOOR_OF = {
  orderHoldRelease: ORDER_DOOR,
  marketMakerOrderHoldRelease: ORDER_DOOR,
  buybackOrderHoldRelease: ORDER_DOOR,
  futuresOrderMarginRelease: 'services/svc-trade/src/futures/matched-orders.ts',
};
const CALLERS_OF = {
  amendReleaseCall: ['services/svc-trade/src/spot/trade-service/order-change.ts'],
  offEngineReleaseCall: ['services/svc-trade/src/spot/trade-service/limit-convert.ts', 'services/svc-trade/src/convert/settle.ts'],
  offEngineHouseReleaseCall: ['services/svc-trade/src/convert/settle.ts'],
};
const FIX = {
  [ORDER_DOOR]:
    'close the order through `finalize` (services/svc-trade/src/spot/trade-service/holds.ts), which releases only after ' +
    '`OrderSettled.prove` finds every fill the engine made written and paid',
  [DOOR_OF.futuresOrderMarginRelease]: 'end the order and let `releaseWhenDone` there release once every fill is applied',
};

const holdReleaseDoor = {
  meta: { type: 'problem', docs: { description: "An order's hold is released in one place, after its fills are paid." } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (TEST_FILE.test(file) || !SERVICE_SRC.test(file)) return {};
    const check = (node, name) => {
      if (typeof name !== 'string' || !Object.hasOwn(DOOR_OF, name)) return;
      const home = DOOR_OF[name];
      if (file === home || file.endsWith(`/${home}`)) return;
      context.report({ node, message: `${name} outside its door (${home}): ${FIX[home]}.` });
    };
    return {
      ImportSpecifier: (node) => {
        const name = node.imported?.name;
        if (!Object.hasOwn(CALLERS_OF, name) || CALLERS_OF[name].some((home) => file === home || file.endsWith(`/${home}`))) return;
        context.report({
          node,
          message: `${name} releases a hold without proof of the fills, for ${CALLERS_OF[name].join(', ')} alone: ${FIX[ORDER_DOOR]}.`,
        });
      },
      Literal: (node) => check(node, node.value),
      TemplateLiteral: (node) => check(node, node.expressions.length === 0 ? node.quasis[0]?.value.cooked : undefined),
      MemberExpression: (node) => check(node, node.computed ? undefined : node.property?.name),
    };
  },
};

export const holdReleaseDoorRules = { 'hold-release-door': holdReleaseDoor };
