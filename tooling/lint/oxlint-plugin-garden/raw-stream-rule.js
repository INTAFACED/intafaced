const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|__fixtures__)\/)/u;
const APP_SOURCE = /(^|\/)apps\/[^/]+\/src\//u;
const STREAM_HOME = /(^|\/)apps\/customer\/src\/shared\/live-socket\.ts$/u;
const OPENERS = new Set(['WebSocket', 'EventSource']);
const GLOBALS = new Set(['window', 'globalThis', 'self']);
const FIX =
  'open it through useLiveSocket in apps/customer/src/shared/live-socket.ts, the one live stream (pass `send` from its ' +
  '`open` handler to subscribe, and a test opener as its last argument)';

function opener(callee) {
  if (callee?.type === 'Identifier') return OPENERS.has(callee.name) ? callee.name : undefined;
  if (callee?.type === 'MemberExpression' && !callee.computed && callee.object?.type === 'Identifier' && GLOBALS.has(callee.object.name))
    return OPENERS.has(callee.property?.name) ? callee.property.name : undefined;
  return undefined;
}

const noRawStream = {
  meta: { type: 'problem', docs: { description: 'An app opens a live stream only through its one stream (shared/live-socket.ts).' } },
  create(context) {
    const file = (context.filename ?? context.getFilename()).replaceAll('\\', '/');
    if (!APP_SOURCE.test(file) || STREAM_HOME.test(file) || TEST_FILE.test(file)) return {};
    return {
      NewExpression(node) {
        const name = opener(node.callee);
        if (name) context.report({ node, message: `\`new ${name}(…)\` opens a second live stream: ${FIX}` });
      },
    };
  },
};

export const rawStreamRules = { 'no-raw-stream': noRawStream };
