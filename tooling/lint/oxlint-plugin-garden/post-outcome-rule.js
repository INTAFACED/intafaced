// garden/no-hand-post-outcome: a ledger post whose reply failed has ONE reader of what it proves,
// packages/ledger-client/src/post-outcome.ts. A caller that reads the failure itself (a list of refusal codes, an
// `err.code === 'ledger.…'` test, a never-connected socket code, its own in-flight wait) treats a code as proof nothing
// booked, but once the client retried, an earlier attempt may still commit: the order row is deleted while its hold
// books, a refund is reversed after it was sent, an adjustment is abandoned after the ledger took it.
// Counted, outside tests, apps, svc-ledger and packages/ledger-client, by syntax:
//  - a code a post is refused with (POST_REFUSALS: the engine's named refusals and the door's codes raised before the
//    key is read) compared with ==/!=, used as a `case`, listed in an array or passed to `.has(` / `.includes(`.
//    `ledger.idempotency_conflict` is not one: it says the key DID book, and leads to reading it;
//  - an `'ECONNREFUSED'`, `'ENOTFOUND'` or `'EAI_AGAIN'` string in a file that imports '@intafaced/ledger-client';
//  - a declared `*IN_FLIGHT_BOUND*` name, a copy of `POST_IN_FLIGHT_BOUND_SECONDS`;
//  - a code given its own name (`const FROZEN = 'ledger.frozen'`), and `instanceof` a ledger refusal class
//    (`InsufficientFundsError`, …): the same reading by another route.
// Not counted: the codes handed to `refusedWith`, a code as an object key or value (a copy table, an error being
// built), the ledger's own code.
// Judged by the lint ratchet: the copies on main are each file's ceiling and a file the change adds starts at zero.
// `node tooling/lint/count-rule.mjs garden/no-hand-post-outcome` prints how many are left and where.
const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;
const IN_SCOPE = /(^|\/)(services|packages)\/[^/]+\/src\//u;
const LEDGER_OWN = /(^|\/)(services\/svc-ledger|packages\/ledger-client)\//u;
const POST_REFUSALS = new Set([
  // DEFINITE_POST_REFUSAL_CODES in packages/ledger-client/src/post-outcome.ts
  'ledger.insufficient_funds',
  'ledger.invalid_entry',
  'ledger.unbalanced',
  'ledger.owner_identity_space',
  'ledger.frozen',
  // raised before or apart from the key lookup, so never proof (post-outcome.ts says why)
  'ledger.unauthenticated',
  'ledger.recipe_required',
  'ledger.custody_layer_off',
  'ledger.freeze_attributed',
  'ledger.caller_unbound',
  'ledger.caller_forbidden',
]);
const NEVER_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);
const FIX =
  "decide with '@intafaced/ledger-client': `refusedWith(err, ['ledger.<code>'])` to branch on a refusal (true only " +
  'when the failure proves nothing committed), `provesPostNotCommitted(err)` to release a claim; anything else is an ' +
  'unknown outcome: keep the claim and read the key (`getTxByKey`) once `POST_IN_FLIGHT_BOUND_SECONDS` have passed. ' +
  'Choosing words or a status for a reply, not whether it booked? Key a table by the code (object keys are not counted). ' +
  'Site by site: tooling/lint/post-outcome/RECIPE.md';

const REFUSAL_CLASSES = new Set(['InsufficientFundsError', 'InvalidEntryError', 'UnbalancedTransactionError', 'OwnerIdentitySpaceError']);
const stringOf = (n) => {
  if (n?.type === 'Literal' && typeof n.value === 'string') return n.value;
  if (n?.type === 'TemplateLiteral' && n.expressions.length === 0 && n.quasis.length === 1) return n.quasis[0].value?.cooked;
  return undefined;
};
const isPostCode = (n) => {
  const v = stringOf(n);
  return v !== undefined && POST_REFUSALS.has(v);
};

const noHandPostOutcome = {
  meta: { type: 'problem', docs: { description: 'A failed ledger post is read only through post-outcome.ts.' } },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (TEST_FILE.test(file) || !IN_SCOPE.test(file) || LEDGER_OWN.test(file)) return {};
    const report = (node, what) => context.report({ node, message: `${what}: ${FIX}.` });
    let importsLedger = false;
    const oneWay = new Set(['refusedWith']);
    const socketCodes = [];
    return {
      ImportDeclaration(node) {
        if (node.source?.value !== '@intafaced/ledger-client') return;
        importsLedger = true;
        for (const sp of node.specifiers ?? [])
          if (sp.type === 'ImportSpecifier' && sp.imported?.name === 'refusedWith' && sp.local?.name) oneWay.add(sp.local.name);
      },
      BinaryExpression(node) {
        if (node.operator === 'instanceof' && node.right?.type === 'Identifier' && REFUSAL_CLASSES.has(node.right.name)) {
          report(node, `\`instanceof ${node.right.name}\` read off an error`);
          return;
        }
        if (!['===', '!==', '==', '!='].includes(node.operator)) return;
        for (const side of [node.left, node.right]) if (isPostCode(side)) report(side, `\`${stringOf(side)}\` read off an error`);
      },
      SwitchCase(node) {
        if (isPostCode(node.test)) report(node.test, `\`${stringOf(node.test)}\` read off an error`);
      },
      ArrayExpression(node) {
        const p = node.parent;
        if (p?.type === 'CallExpression' && p.callee?.type === 'Identifier' && oneWay.has(p.callee.name)) return;
        for (const el of node.elements) if (isPostCode(el)) report(el, `\`${stringOf(el)}\` in a hand list of ledger refusals`);
      },
      CallExpression(node) {
        const c = node.callee;
        if (c?.type !== 'MemberExpression' || c.computed || !['has', 'includes'].includes(c.property?.name)) return;
        const arg = node.arguments?.[0];
        if (isPostCode(arg)) report(arg, `\`${stringOf(arg)}\` looked up in a hand list of ledger refusals`);
      },
      Literal(node) {
        if (typeof node.value === 'string' && NEVER_SENT.has(node.value)) socketCodes.push(node);
      },
      VariableDeclarator(node) {
        if (node.id?.type !== 'Identifier') return;
        if (/IN_FLIGHT_BOUND/u.test(node.id.name)) report(node.id, `\`${node.id.name}\`, a copy of POST_IN_FLIGHT_BOUND_SECONDS`);
        else if (isPostCode(node.init)) report(node.init, `\`${stringOf(node.init)}\` given its own name, \`${node.id.name}\``);
      },
      'Program:exit'() {
        if (!importsLedger) return;
        for (const n of socketCodes) report(n, `\`${n.value}\`, a hand reading of a never-sent post`);
      },
    };
  },
};

export const postOutcomeRules = { 'no-hand-post-outcome': noHandPostOutcome };
