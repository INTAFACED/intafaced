const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;
/** The practice exchange: placing and cancelling there is a step of its own book, done at once, and a refusal throws into the caller. */
const OWN_BOOK = /(^|\/)packages\/venue-practice\/src\//u;
/** What these do is the same wherever they are called: they send an order, a cancel, a payment or a posting. */
const SENDS = new Set([
  'placeOrder',
  'placeOrders',
  'submitOrder',
  'cancelOrder',
  'cancelOrders',
  'cancelAllOrders',
  'createSpotOrder',
  'cancelSpotOrder',
  'postRecipe',
  'sendRawTransaction',
  'sendTransaction',
]);
/** On a screen these are the press that sends. Elsewhere the same words are a socket or a queue. */
const SCREEN = /(^|\/)apps\/customer\/src\/next\/(ui|pay-page)\//u;
const PRESSES = new Set(['send', 'collect', 'ask', 'giveBack', 'reply', 'schedule']);
/** In a service the door to the exchange, by the name it has everywhere. */
const DOORS = new Set(['door', 'venue', 'userVenueDoor']);

const WRAPPERS = new Set(['ChainExpression', 'TSNonNullExpression', 'TSAsExpression', 'ParenthesizedExpression']);
const plain = (node) => (node && WRAPPERS.has(node.type) ? plain(node.expression) : node);
const nameOf = (node) => {
  const n = plain(node);
  if (n?.type === 'Identifier') return n.name;
  return n?.type === 'MemberExpression' && !n.computed ? n.property.name : undefined;
};
const isNothing = (node) =>
  !node ||
  (node.type === 'Identifier' && node.name === 'undefined') ||
  (node.type === 'Literal' && node.value === null) ||
  (node.type === 'UnaryExpression' && node.operator === 'void') ||
  (node.type === 'BlockStatement' && node.body.length === 0);
/** A handler that does something with the failure. `() => undefined` doesn't. */
const hears = (handler) =>
  !!handler &&
  !isNothing(handler) &&
  !(['ArrowFunctionExpression', 'FunctionExpression'].includes(handler.type) && isNothing(handler.body));

const noUnheardSend = {
  meta: { type: 'problem', docs: { description: 'The failure of an order or a payment reaches somebody.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (TEST_FILE.test(file) || OWN_BOOK.test(file)) return {};
    const isScreen = SCREEN.test(file);
    /** `isLoose`: nobody waits for it. What is waited for throws to whoever called, unless a handler swallowed it. */
    const check = (node, { isLoose, isVoid }) => {
      let call = plain(node);
      let [isChained, isFollowed, isSwallowed] = [false, false, false];
      for (;;) {
        if (call?.type !== 'CallExpression') return;
        const callee = plain(call.callee);
        const step = callee?.type === 'MemberExpression' ? nameOf(callee) : undefined;
        if (step !== 'then' && step !== 'catch' && step !== 'finally') break;
        const handler = step === 'catch' ? call.arguments[0] : step === 'then' ? call.arguments[1] : undefined;
        // What a handler gives back is read by the `then` after it, so that one hears it.
        if (handler && (isFollowed || hears(handler))) return;
        if (handler) isSwallowed = true;
        if (step === 'then') isFollowed = true;
        isChained = true;
        call = plain(callee.object);
      }
      if (!isLoose && !isSwallowed) return;
      const callee = plain(call.callee);
      const name = nameOf(callee);
      const owner = callee?.type === 'MemberExpression' ? nameOf(callee.object) : undefined;
      const sends =
        SENDS.has(name) ||
        (name === 'submit' && DOORS.has(owner)) ||
        (isScreen && owner !== undefined && PRESSES.has(name) && (isChained || isVoid));
      if (!sends) return;
      context.report({
        node: call,
        message:
          `When \`${name}\` fails here, nobody hears it: await it where the caller says what went wrong, or end the chain with a ` +
          '`.catch` that tells the person ("No answer yet" when it may have got out).',
      });
    };
    return {
      ExpressionStatement: ({ expression }) => {
        const node = plain(expression);
        if (node.type === 'AwaitExpression') check(node.argument, { isLoose: false });
        else if (node.type === 'CallExpression') check(node, { isLoose: true });
      },
      UnaryExpression: (node) => {
        if (node.operator === 'void') check(node.argument, { isLoose: true, isVoid: true });
      },
    };
  },
};

export const unheardSendRules = { 'no-unheard-send': noUnheardSend };
