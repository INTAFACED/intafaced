import { readFileSync } from 'node:fs';

const REAL_APP = /(?:^|\/)apps\/customer\/tests\/real-app\/.+\.mjs$/u;
const CRAWL = /(?:^|\/)menu-reach\.pw\.mjs$/u;
let cached;
const allowed = () => (cached ??= new Set(JSON.parse(readFileSync(new URL('./deep-entries.json', import.meta.url), 'utf8')).entries));

function pathOf(arg) {
  if (arg?.type === 'Literal' && typeof arg.value === 'string') return arg.value.startsWith('/') ? arg.value : null;
  if (arg?.type === 'TemplateLiteral') {
    const head = arg.quasis[0]?.value?.cooked ?? '';
    if (!head.startsWith('/')) return null;
    return arg.expressions.length ? '' : head;
  }
  return null;
}

const noDeepEntry = {
  meta: {
    type: 'problem',
    docs: { description: 'A journey enters the customer app at the front page, Home, a menu row or a listed room, then clicks.' },
  },
  create(context) {
    const file = context.filename ?? context.getFilename();
    if (!REAL_APP.test(file) || CRAWL.test(file)) return {};
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee?.type !== 'MemberExpression' || callee.computed || callee.property?.name !== 'goto') return;
        const raw = pathOf(node.arguments[0]);
        if (raw === null) return;
        const path = raw === '' ? '' : raw.split(/[?#]/u)[0].replace(/\/+$/u, '') || '/';
        if (path && allowed().has(path)) return;
        context.report({
          node,
          message:
            `${path ? `\`goto('${path}')\` enters` : 'a `goto` of a path built from values enters'} the app at a screen a trader can't open from ` +
            'the front page, Home, a menu or the All services index: a step on a screen no menu path reaches is not proven ' +
            "(the beta reach check, tooling/ci/menu-reach.mjs). Enter at '/', '/home', a menu row (app-links.ts) or a room All services lists, " +
            'then click to the screen as a trader does (a room this change adds is listed once main has it: tooling/lint/deep-entries.mjs)',
        });
      },
    };
  },
};

export const deepEntryRules = { 'no-deep-entry': noDeepEntry };
