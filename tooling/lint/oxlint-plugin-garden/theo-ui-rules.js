import {
  ANY_TEST_FILE,
  CAP_SCHEMA,
  UI_PRODUCT_CODE,
  VENDOR_OR_DIST,
  createCapTracker,
  propName,
  repoRelPath,
  unwrap,
} from './theo-allowlist.js';

const EFFECT_HOOKS = new Set(['useEffect', 'useLayoutEffect', 'useInsertionEffect']);
const EM_DASH = '\u2014';
const SPARKLE_NAME = /sparkle/iu;
const SPARKLE_SYMBOL = /^(?:(?:[\w]+\.)*sparkles?(?:\.[\w.]+)?|auto_awesome(?:_\w+)?)$/u;
const TABLER_SOURCE = /^@tabler\/icons(?:-react|-react-native)?(?:\/|$)/u;
const INTRINSIC_HTML = /^[a-z]/u;
const TITLE_ACCESSIBLE_NAME = new Set(['embed', 'frame', 'iframe', 'math', 'object']);
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self']);

const isUiProduct = (rel) => UI_PRODUCT_CODE.test(rel) && !ANY_TEST_FILE.test(rel) && !VENDOR_OR_DIST.test(rel);

const noUnreasonedStateSync = {
  meta: {
    type: 'suggestion',
    docs: {
      description: 'Report React effect hooks across app/UI product code; prefer render derivation, handlers, keys, or useResource.',
    },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!isUiProduct(rel)) return {};
    if (!/use(?:Layout|Insertion)?Effect/u.test(context.sourceCode.text)) return {};
    const allow = createCapTracker(context, 'legacy-state-sync-allowlist.json');
    const msg =
      'Avoid useEffect/useLayoutEffect for state sync: compute derived values during render, handle user actions in event handlers, ' +
      'reset state with `key`, or load data with `useResource`. Keep an effect only to sync with an external DOM/subscription and document why.';
    return {
      CallExpression(node) {
        const callee = unwrap(node.callee);
        if (!callee) return;
        let name = null;
        if (callee.type === 'Identifier') name = callee.name;
        else if (callee.type === 'MemberExpression' && !callee.computed) name = propName(callee.property);
        if (!name || !EFFECT_HOOKS.has(name) || allow()) return;
        context.report({ node: node.callee, message: msg });
      },
    };
  },
};

const noEmDashCopy = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Disallow em dashes in UI product copy strings and JSX text.' },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!isUiProduct(rel)) return {};
    if (!context.sourceCode.text.includes(EM_DASH)) return {};
    const allow = createCapTracker(context, 'legacy-em-dash-copy-allowlist.json');
    const msg = 'No em dashes in product copy. Use a period, comma, colon, or parentheses instead.';
    const check = (node, text) => {
      if (!text || !text.includes(EM_DASH) || allow()) return;
      context.report({ node, message: msg });
    };
    return {
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked);
      },
      JSXText(node) {
        check(node, node.value);
      },
    };
  },
};

const noSparklesIcon = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow sparkles icons; they label a control as AI instead of saying what it does.' },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!isUiProduct(rel)) return {};
    if (!/sparkle|auto_awesome/iu.test(context.sourceCode.text)) return {};
    const allow = createCapTracker(context, 'legacy-sparkles-icon-allowlist.json');
    const msg = "Sparkles says 'AI', not what the control does. Pick an icon for the action itself.";
    return {
      ImportDeclaration(node) {
        const source = node.source.value;
        if (source === 'lucide' || source === 'lucide-react' || TABLER_SOURCE.test(source)) {
          if (TABLER_SOURCE.test(source) && SPARKLE_NAME.test(source.split('/').at(-1) ?? '')) {
            if (!allow()) context.report({ node: node.source, message: msg });
            return;
          }
          for (const s of node.specifiers) {
            if (s.type !== 'ImportSpecifier') continue;
            const imp = s.imported.type === 'Identifier' ? s.imported.name : s.imported.value;
            if (SPARKLE_NAME.test(imp) && !allow()) context.report({ node: s, message: msg });
          }
        }
      },
      Literal(node) {
        if (typeof node.value !== 'string' || !SPARKLE_SYMBOL.test(node.value)) return;
        if (node.parent?.type === 'ImportDeclaration' || allow()) return;
        context.report({ node, message: msg });
      },
      TemplateElement(node) {
        if (!SPARKLE_SYMBOL.test(node.value.cooked ?? '') || allow()) return;
        context.report({ node, message: msg });
      },
    };
  },
};

const noNativeTitleTooltip = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow native HTML title attributes as tooltips on intrinsic JSX elements.' },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!isUiProduct(rel)) return {};
    if (!context.sourceCode.text.includes('title')) return {};
    const allow = createCapTracker(context, 'legacy-native-title-tooltip-allowlist.json');
    const msg =
      'Do not use the native HTML `title` attribute as a tooltip. Use the styled Tooltip component from @intafaced/ui or visible text.';
    return {
      JSXOpeningElement(node) {
        if (node.name?.type !== 'JSXIdentifier') return;
        if (!INTRINSIC_HTML.test(node.name.name) || TITLE_ACCESSIBLE_NAME.has(node.name.name)) return;
        for (const attr of node.attributes) {
          if (attr.type !== 'JSXAttribute' || attr.name?.type !== 'JSXIdentifier' || attr.name.name !== 'title') continue;
          if (allow()) return;
          context.report({ node: attr, message: msg });
        }
      },
    };
  },
};

function isResizeObserverCtor(node) {
  const n = unwrap(node);
  if (!n) return false;
  if (n.type === 'Identifier') return n.name === 'ResizeObserver';
  if (n.type !== 'MemberExpression' || n.object?.type !== 'Identifier' || !GLOBAL_OBJECTS.has(n.object.name)) return false;
  return propName(n.property) === 'ResizeObserver';
}

const noRawResizeObserver = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow constructing ResizeObserver directly in UI components; use a shared resize helper.' },
    schema: CAP_SCHEMA,
  },
  create(context) {
    const rel = repoRelPath(context);
    if (!isUiProduct(rel)) return {};
    if (!context.sourceCode.text.includes('ResizeObserver')) return {};
    const allow = createCapTracker(context, 'legacy-raw-resize-observer-allowlist.json');
    return {
      NewExpression(node) {
        if (!isResizeObserverCtor(node.callee) || allow()) return;
        context.report({
          node: node.callee,
          message:
            'Do not construct `ResizeObserver` directly in UI code; use a shared resize observer helper so cleanup and frame timing stay consistent.',
        });
      },
    };
  },
};

export const theoUiRules = {
  'no-unreasoned-state-sync': noUnreasonedStateSync,
  'no-em-dash-copy': noEmDashCopy,
  'no-sparkles-icon': noSparklesIcon,
  'no-native-title-tooltip': noNativeTitleTooltip,
  'no-raw-resize-observer': noRawResizeObserver,
};
