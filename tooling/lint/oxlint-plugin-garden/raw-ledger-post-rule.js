// garden/no-raw-ledger-post: the ledger alone builds a post, by a named recipe (docs/agents/shape.md, rule 3). A service
// names the recipe and its inputs on svc-ledger's `postRecipe` door (packages/ledger-client/src/post-recipe-client.ts
// `RecipePoster`: `createHttpRecipePoster`, in tests `recipePosterOver`), as svc-bank's cashback does
// (crates/svc-bank/src/cards/moves/cashback.rs). A raw `<ledger>.post(request)` hands the ledger entries the caller
// assembled, so a recipe changed in svc-ledger and a caller's copy drift apart, and a caller can tweak what a recipe
// built (`{ ...base, idempotencyKey: … }`) before posting it.
// Counted, outside tests, svc-ledger and packages/ledger-client, by syntax: a call of `.post(` on a receiver whose own
// name holds "ledger" (`ledger.post`, `this.ledger.post`, `deps.ledger?.post`, `svc.ledgerClient.post`). Not counted:
// another `.post(` (an HTTP client's), and the ledger's own code.
// Judged by the lint ratchet: the posts on main are each file's ceiling and a file the change adds starts at zero
// (tooling/ci/lint-ratchet.mjs, tooling/lint/ratchet.json failInAddedFiles). `node tooling/lint/count-rule.mjs
// garden/no-raw-ledger-post` prints how many are left and where.
const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;
const LEDGER_OWN = /(^|\/)(services\/svc-ledger|packages\/ledger-client)\//u;
const FIX =
  "post the recipe by name and inputs through the ledger's postRecipe door (packages/ledger-client/src/post-recipe-client.ts " +
  '`RecipePoster`: createHttpRecipePoster, in tests recipePosterOver), as crates/svc-bank/src/cards/moves/cashback.rs does; ' +
  'a recipe not on the door yet gets its entry in post-recipe-record.ts `RECIPE_DOORS` and crates/svc-ledger/src/posting/recipe_door.rs';

/** Strip `as T`, `satisfies T`, `x!`, parentheses and `?.` chains. */
const bare = (n) => {
  let x = n;
  while (
    x &&
    (x.type === 'TSAsExpression' ||
      x.type === 'TSSatisfiesExpression' ||
      x.type === 'TSNonNullExpression' ||
      x.type === 'ParenthesizedExpression' ||
      x.type === 'TSTypeAssertion' ||
      x.type === 'ChainExpression')
  )
    x = x.expression;
  return x;
};
/** The receiver's own name: `ledger`, or the last property of `this.deps.ledger`. */
const nameOf = (n) => {
  const x = bare(n);
  if (x?.type === 'Identifier') return x.name;
  if (x?.type === 'MemberExpression' && !x.computed && x.property?.type === 'Identifier') return x.property.name;
  return undefined;
};

const noRawLedgerPost = {
  meta: { type: 'suggestion', docs: { description: 'A service posts to the ledger by a named recipe, never a post it assembled.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (TEST_FILE.test(file) || LEDGER_OWN.test(file)) return {};
    return {
      CallExpression(node) {
        const c = bare(node.callee);
        if (c?.type !== 'MemberExpression' || c.computed || c.property?.name !== 'post') return;
        if (!/ledger/iu.test(nameOf(c.object) ?? '')) return;
        context.report({ node, message: `a ledger post the caller assembled: ${FIX}.` });
      },
    };
  },
};

export const rawLedgerPostRules = { 'no-raw-ledger-post': noRawLedgerPost };
