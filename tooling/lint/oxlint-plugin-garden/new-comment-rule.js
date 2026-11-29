// garden/no-new-comment: product code says what it means in code, not in comments. Each comment in product code is a
// finding, and tooling/ci/lint-ratchet.mjs fails a change whose touched files gain one, so the comments on main stand
// as a count that only falls. Kept, never a finding (pstack agents/comment-sicko.md, cursor/plugins@4d5593e):
//   a licence or copyright header;
//   a directive: a lint suppression, `@ts-*`, `prettier-ignore`, a bundler or coverage hint, `look-drift-allow:`;
//   a `/** */` doc comment outside a function body, where it documents a declaration, a member or a field;
//   a cited outside constraint: a URL, `owner/repo#n`, or an RFC, EIP, ERC or BIP number.
// Tests are not judged.

const PRODUCT = /(?:^|\/)(?:apps|services|packages|sdks|sites|plugins)\//u;
const VENDORED = /\/(?:vendor|vendored|node_modules)\//u;
const TEST_FILE = /(?:^|\/)(?:tests?|testing|__tests__|fixtures)\/|\.(?:test|spec|pw|testkit)\.[cm]?[jt]sx?$/u;

const LICENCE = /\b(?:copyright|licen[cs]ed?|SPDX-License-Identifier)\b|©/iu;
const DIRECTIVE =
  /^[\s*]*(?:(?:oxlint|eslint)-|@ts-|prettier-ignore|biome-ignore|c8 |v8 ignore|istanbul |#(?:end)?region\b|[@#]__PURE__|@vite-ignore|webpack[A-Z]|@jsx|\/\s*<reference\b)|look-drift-allow:/u;
const LINK = /https?:\/\/|\b[\w.-]+\/[\w.-]+#\d+|\b(?:RFC|EIP|ERC|BIP)[- ]?\d+/u;

/** The kept kind a comment's text is (`licence`, `directive`, `link`), or null when its text alone keeps nothing. */
export function keptKind(text) {
  if (DIRECTIVE.test(text)) return 'directive';
  if (LICENCE.test(text)) return 'licence';
  if (LINK.test(text)) return 'link';
  return null;
}

const MESSAGE = 'a comment in product code: say it in code (a name, a type, a test), or delete it';

const noNewComment = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Product code says it in code: a comment that is not a kept kind is a finding.' },
  },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (!PRODUCT.test(file) || VENDORED.test(file) || TEST_FILE.test(file)) return {};
    const bodies = [];
    const body = (node) => {
      if (node.body?.type === 'BlockStatement') bodies.push([node.body.start, node.body.end]);
    };
    const inBody = (c) => bodies.some(([from, to]) => c.start > from && c.end < to);
    const isDoc = (c) => c.type === 'Block' && c.value.startsWith('*') && !c.value.startsWith('**');
    return {
      FunctionDeclaration: body,
      FunctionExpression: body,
      ArrowFunctionExpression: body,
      'Program:exit'() {
        for (const c of context.sourceCode.getAllComments()) {
          if (keptKind(c.value) || (isDoc(c) && !inBody(c))) continue;
          context.report({ loc: c.loc, message: MESSAGE });
        }
      },
    };
  },
};

export const newCommentRules = { 'no-new-comment': noNewComment };
