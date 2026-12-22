import { ANY_TEST_FILE, CAP_SCHEMA, UI_PRODUCT_CODE, VENDOR_OR_DIST, createCapTracker, repoRelPath } from './theo-allowlist.js';

const EM_DASH = '\u2014';

const isUiProduct = (rel) => UI_PRODUCT_CODE.test(rel) && !ANY_TEST_FILE.test(rel) && !VENDOR_OR_DIST.test(rel);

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

export const theoUiRules = { 'no-em-dash-copy': noEmDashCopy };
