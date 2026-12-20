import { posix } from 'node:path';

const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|__fixtures__)\/)/u;
const SRC_TREE = /(?:^|\/)(?:services|apps|packages)\/[^/]+\/src(?:\/|$)/u;
const TOOLING_TREE = /(?:^|\/)tooling\//u;
const FIXTURE = /\/(?:fixtures|__fixtures__)\//u;
const CODE_EXT = /\.(?:[cm]?[jt]sx?)$/u;
const ANY_EXT = /\.[A-Za-z0-9]+$/u;
const GENERATED = /\.generated\.[cm]?[jt]sx?$/u;
const READS = new Set(['readFileSync', 'readFile']);
const FIX =
  'a test reads no source text: call the code and assert on its answer, records or events; a rule about what code ' +
  'imports or names is a lint in tooling/lint/oxlint-plugin-garden or a check in tooling/ci/boundary-scan.mjs';

const TEMP = '\u0000temp';
const TEMP_CALLS = new Set(['mkdtempSync', 'mkdtemp', 'tmpdir']);
const at = (node) => node.range?.[0] ?? node.start ?? 0;
function scopeOf(node) {
  for (let p = node.parent; p; p = p.parent)
    if (/^(BlockStatement|Program|StaticBlock)$/.test(p.type) || /Function/.test(p.type)) return p.range ?? [p.start, p.end];
  return [0, Infinity];
}
function declOf(consts, name, use) {
  let best = null;
  for (const d of consts.get(name) ?? []) if (d.scope[0] <= use && use <= d.scope[1] && d.at <= use && (!best || d.at > best.at)) best = d;
  return best?.init ?? null;
}

function pieces(node, consts, depth = 0) {
  if (!node || depth > 4) return [];
  switch (node.type) {
    case 'Literal':
      return typeof node.value === 'string' ? [node.value] : [];
    case 'TemplateLiteral':
      return node.quasis.map((q) => q.value?.cooked ?? q.value?.raw ?? '').filter(Boolean);
    case 'BinaryExpression':
      return [...pieces(node.left, consts, depth), ...pieces(node.right, consts, depth)];
    case 'CallExpression':
    case 'NewExpression': {
      const callee = node.callee?.type === 'MemberExpression' ? node.callee.property?.name : node.callee?.name;
      if (TEMP_CALLS.has(callee)) return [TEMP];
      return node.arguments.flatMap((a) => pieces(a, consts, depth));
    }
    case 'Identifier': {
      const init = declOf(consts, node.name, at(node));
      return init ? pieces(init, consts, depth + 1) : [];
    }
    case 'MemberExpression':
      return !node.computed && node.property?.name === 'pathname' ? pieces(node.object, consts, depth) : [];
    case 'TSAsExpression':
    case 'TSNonNullExpression':
    case 'ParenthesizedExpression':
      return pieces(node.expression, consts, depth);
    default:
      return [];
  }
}

const noSourceTextTest = {
  meta: { type: 'suggestion', docs: { description: 'A test checks behaviour, never the text of a source file.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!TEST_FILE.test(file)) return {};
    const consts = new Map();
    const reads = [];
    return {
      VariableDeclarator(node) {
        if (node.id?.type === 'Identifier' && node.init)
          consts.set(node.id.name, [...(consts.get(node.id.name) ?? []), { init: node.init, at: at(node), scope: scopeOf(node) }]);
      },
      CallExpression(node) {
        const c = node.callee;
        const name = c?.type === 'Identifier' ? c.name : c?.type === 'MemberExpression' && !c.computed ? c.property?.name : undefined;
        if (name && READS.has(name) && node.arguments.length > 0) reads.push(node);
      },
      'Program:exit'() {
        for (const node of reads) {
          const parts = pieces(node.arguments[0], consts);
          if (parts.includes(TEMP)) continue;
          const path = parts.join('/').replace(/\/+/gu, '/');
          if (!path) continue;
          const asWritten = SRC_TREE.test(path) || TOOLING_TREE.test(path);
          const where = asWritten ? path : posix.join(posix.dirname(file), path);
          const nearTooling = asWritten || /^(?:\.\.?\/|[^/]+$)/u.test(path);
          const name = where.split('/').pop() ?? '';
          const code = !FIXTURE.test(where) && !GENERATED.test(name);
          const source =
            code &&
            ((SRC_TREE.test(where) && (CODE_EXT.test(name) || !ANY_EXT.test(name))) ||
              (TOOLING_TREE.test(where) && nearTooling && CODE_EXT.test(name)));
          if (source) context.report({ node, message: `this test reads source text (\`${path}\`): ${FIX}` });
        }
      },
    };
  },
};

export const sourceTextTestRules = { 'no-source-text-test': noSourceTextTest };
