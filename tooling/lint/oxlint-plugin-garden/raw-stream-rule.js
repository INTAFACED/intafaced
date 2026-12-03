// garden/no-raw-stream: an app opens a live stream only through its one stream, `useLiveSocket` in
// apps/customer/src/shared/live-socket.ts (docs/agents/shape.md, rule 4). The trade book and the chart's candles each
// once opened their own WebSocket with their own reconnect, retry and stale-event handling, and the two drifted apart.
// Fires on `new WebSocket(…)` and `new EventSource(…)` (also through `window.`, `globalThis.` or `self.`) in an app's
// source outside that file and outside tests. Judged by the lint ratchet with failInAddedFiles: none are left, so any
// new one fails (tooling/ci/lint-ratchet.mjs, tooling/lint/ratchet.json).
const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|__fixtures__)\/)/u;
const APP_SOURCE = /(^|\/)apps\/[^/]+\/src\//u;
const STREAM_HOME = /(^|\/)apps\/customer\/src\/shared\/live-socket\.ts$/u;
const OPENERS = new Set(['WebSocket', 'EventSource']);
const GLOBALS = new Set(['window', 'globalThis', 'self']);
const FIX =
  'open it through useLiveSocket in apps/customer/src/shared/live-socket.ts, the one live stream (pass `send` from its ' +
  '`open` handler to subscribe, and a test opener as its last argument)';

/** `WebSocket`, or `window.WebSocket` and the like: the name of the opener, else undefined. */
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
