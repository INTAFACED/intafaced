const TEST_FILE = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/u;
const IN_SCOPE = /(^|\/)(services|packages)\/[^/]+\/src\//u;
const OWN = /(^|\/)(services\/svc-ledger|packages\/ledger-client|packages\/db)\//u;
const FUNCTIONS = new Set(['FunctionExpression', 'ArrowFunctionExpression', 'FunctionDeclaration']);
const FIX =
  "read the row under its lock with `claimRow` from '@intafaced/db': lock it (`SELECT … FOR UPDATE`), decide, and record " +
  'what you decided (a state move, the amounts you will post) in one transaction; post from what it returns, so a replay ' +
  'posts the same bodies under the same keys and every other writer of the row waits for the lock and sees the claim';

const LOCK = /\bFOR\s+(?:NO\s+KEY\s+UPDATE|UPDATE|SHARE|KEY\s+SHARE)\b/iu;
const TABLE = String.raw`("?[a-z_][a-z0-9_]*"?(?:\."?[a-z_][a-z0-9_]*"?)?)`;
const name = (t) => t.replaceAll('"', '').toLowerCase();

const sqlOf = (node) => node.quasi.quasis.map((q) => q.value?.cooked ?? q.value?.raw ?? '').join('?');

function written(text) {
  const out = new Set();
  for (const m of text.matchAll(new RegExp(String.raw`\bUPDATE\s+(?:ONLY\s+)?${TABLE}\s+(?:AS\s+\w+\s+)?SET\b`, 'giu')))
    out.add(name(m[1]));
  for (const m of text.matchAll(new RegExp(String.raw`\bDELETE\s+FROM\s+(?:ONLY\s+)?${TABLE}`, 'giu'))) out.add(name(m[1]));
  if (/\bON\s+CONFLICT\b[\s\S]*\bDO\s+UPDATE\b/iu.test(text))
    for (const m of text.matchAll(new RegExp(String.raw`\bINSERT\s+INTO\s+${TABLE}`, 'giu'))) out.add(name(m[1]));
  return out;
}

function unlockedReads(text) {
  if (!/^\s*(?:WITH\b[\s\S]*?\)\s*)?SELECT\b/iu.test(text) || LOCK.test(text)) return new Set();
  const out = new Set();
  for (const m of text.matchAll(new RegExp(String.raw`\b(?:FROM|JOIN)\s+(?:ONLY\s+)?${TABLE}`, 'giu'))) out.add(name(m[1]));
  return out;
}

const bare = (n) => {
  let x = n;
  while (
    x &&
    ['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression', 'ChainExpression'].includes(x.type)
  )
    x = x.expression;
  return x;
};
const ownName = (n) => {
  const x = bare(n);
  if (x?.type === 'Identifier') return x.name;
  if (x?.type === 'MemberExpression' && !x.computed && x.property?.type === 'Identifier') return x.property.name;
  return undefined;
};
const isLedgerPost = (node) => {
  const c = bare(node.callee);
  if (c?.type !== 'MemberExpression' || c.computed) return false;
  const m = c.property?.name;
  return m === 'postRecipe' || (m === 'post' && /ledger/iu.test(ownName(c.object) ?? ''));
};

function outerFunction(node) {
  let found = null;
  for (let n = node.parent; n; n = n.parent) {
    if (FUNCTIONS.has(n.type)) found = n;
    if (found && ['MethodDefinition', 'PropertyDefinition', 'Property'].includes(n.type)) break;
  }
  return found;
}

const noUnlockedReadModifyWrite = {
  meta: {
    type: 'problem',
    docs: { description: 'Money code reads a row it decides from and writes back under its lock, through claimRow.' },
  },
  create(context) {
    const file = String(context.filename ?? context.getFilename())
      .split('\\')
      .join('/');
    if (TEST_FILE.test(file) || !IN_SCOPE.test(file) || OWN.test(file)) return {};
    const byFunction = new Map();
    const of = (fn) => byFunction.get(fn) ?? byFunction.set(fn, { posts: false, writes: new Set(), reads: [] }).get(fn);
    return {
      TaggedTemplateExpression(node) {
        const fn = outerFunction(node);
        if (!fn) return;
        const text = sqlOf(node);
        const f = of(fn);
        for (const t of written(text)) f.writes.add(t);
        for (const t of unlockedReads(text)) f.reads.push({ node, table: t });
      },
      CallExpression(node) {
        if (!isLedgerPost(node)) return;
        const fn = outerFunction(node);
        if (fn) of(fn).posts = true;
      },
      'Program:exit'() {
        for (const f of byFunction.values()) {
          if (!f.posts) continue;
          const seen = new Set();
          for (const r of f.reads) {
            if (!f.writes.has(r.table) || seen.has(r.node)) continue;
            seen.add(r.node);
            context.report({
              node: r.node,
              message: `\`${r.table}\` read without its row lock, then written after a ledger post: ${FIX}.`,
            });
          }
        }
      },
    };
  },
};

export const unlockedReadRules = { 'no-unlocked-read-modify-write': noUnlockedReadModifyWrite };
