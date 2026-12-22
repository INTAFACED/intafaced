// Temporary: wraps every decision of the product code. Same tree in, same numbers out.
const { execSync } = require('node:child_process'),
  { createRequire } = require('node:module'),
  fs = require('node:fs'),
  path = require('node:path');
const ROOT = process.cwd(),
  { parseSync } = createRequire(path.join(ROOT, 'package.json'))('oxc-parser');
const only = process.env.PM_ONLY ? new Set(process.env.PM_ONLY.split(',')) : null,
  dry = process.argv[2] === '--dry';
const DIST = (process.env.PM_DIST ?? 'venue-hyperliquid,venue-contracts,money-math,exchange-contract,contracts').split(',');
const src = execSync('git ls-files apps/customer/src apps/admin/src', { encoding: 'utf8', maxBuffer: 1 << 28 })
  .trim()
  .split('\n')
  .filter(
    (f) =>
      /\.tsx?$/.test(f) &&
      !/\.(test|spec|pw)\.|\.d\.ts$|(^|\/)(harness|fixtures|__fixtures__|testing|mock|desk-fit)\/|\.(testkit|test-util)\.|mock-contract-kit|contract-cases|money-test-kit|\/fixtures\.ts$|\/testing\.tsx$/.test(
        f,
      ),
  );
const dist = [];
for (const p of DIST) {
  const d = `packages/${p}/dist`;
  if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d, { recursive: true }).sort())
    if (f.endsWith('.js') && !/\.test\.js$|generated/.test(f)) dist.push(`${d}/${f}`);
}
const files = [...src.sort(), ...dist];
const DEF = `;globalThis.__pm||globalThis.process?.getBuiltinModule?.('node:module').createRequire('/')('/tmp/pm/.pm/rt.cjs');`;
const CMP = new Set(['===', '!==', '==', '!=', '<', '>', '<=', '>=', 'in', 'instanceof']);
const table = [];
let skipped = 0;
for (const file of files) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  let r;
  try {
    r = parseSync(file, text);
  } catch {
    skipped++;
    continue;
  }
  if (r.errors.length) {
    skipped++;
    continue;
  }
  const ins = [],
    mine = [],
    fn = [''];
  const lineAt = (() => {
    const L = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') L.push(i + 1);
    return (o) => {
      let a = 0,
        b = L.length - 1;
      while (a < b) {
        const m = (a + b + 1) >> 1;
        if (L[m] <= o) a = m;
        else b = m - 1;
      }
      return a + 1;
    };
  })();
  const add = (k, s, e) => {
    mine.push([file, k, s, e, lineAt(s), fn[fn.length - 1]]);
    return table.length + mine.length - 1;
  };
  const wrap = (f, k, n) => {
    const i = add(k, n.start, n.end);
    ins.push([n.start, 1, `${f}(${i},(`], [n.end, 0, '))']);
  };
  const done = new Set();
  const dec = (n) => {
    if (!n || done.has(n)) return;
    done.add(n);
    wrap('__pm', 'if', n);
  };
  const nameOf = (n) => (n?.type === 'Identifier' ? n.name : n?.type === 'MemberExpression' ? nameOf(n.property) : '');
  const body = (b) => {
    const real = b.body.filter((x) => x.directive).pop();
    ins.push([real ? real.end : b.start + 1, 1, `;__pmh(${add('fn', b.start, b.end)});`]);
  };
  const walk = (x, up) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) return void x.forEach((y) => walk(y, up));
    const t = x.type;
    if (
      typeof t === 'string' &&
      t.startsWith('TS') &&
      !/^TS(As|Satisfies|NonNull|Export|Module|Instantiation|Parameter|Enum|TypeAssertion)/.test(t)
    )
      return;
    if (x.declare || t === 'ImportDeclaration' || t === 'TSEnumDeclaration') return;
    let named = null;
    if (t === 'FunctionDeclaration' || t === 'FunctionExpression' || t === 'ArrowFunctionExpression') {
      named =
        x.id?.name ||
        (up?.type === 'VariableDeclarator'
          ? nameOf(up.id)
          : up?.type === 'Property' || up?.type === 'MethodDefinition'
            ? nameOf(up.key)
            : '') ||
        fn[fn.length - 1];
      fn.push(named);
      if (t === 'ArrowFunctionExpression' && x.expression) {
        const e = x.body.type === 'FunctionBody' ? x.body.body[0].expression : x.body;
        ins.push([e.start, 1, `(__pmh(${add('fn', e.start, e.end)}),(`], [e.end, 0, '))']);
      } else if (x.body) body(x.body);
    } else if (t === 'IfStatement') dec(x.test);
    else if (t === 'ConditionalExpression') dec(x.test);
    else if (t === 'LogicalExpression' && x.operator !== '??') {
      done.add(x.left);
      wrap(x.operator === '&&' ? '__pma' : '__pmo', x.operator === '&&' ? 'and' : 'or', x.left);
    } else if (t === 'BinaryExpression' && CMP.has(x.operator) && !done.has(x)) dec(x);
    else if (
      t === 'JSXAttribute' &&
      /^(aria-)?disabled$|^ready$|^blocked$/.test(x.name?.name ?? '') &&
      x.value?.type === 'JSXExpressionContainer'
    )
      dec(x.value.expression);
    else if (t === 'ExpressionStatement') {
      const c = x.expression.type === 'AwaitExpression' ? x.expression.argument : x.expression;
      if (c?.type === 'CallExpression' && /^(assert|require|ensure|verify|check|guard|must|refuse|enforce)[A-Z]?/.test(nameOf(c.callee))) {
        const i = add('call', x.start, x.end);
        ins.push([x.expression.start, 1, `__pmc(${i})||(`], [x.expression.end, 0, ')']);
      }
    }
    for (const k of Object.keys(x))
      if (!['type', 'typeAnnotation', 'returnType', 'typeArguments', 'typeParameters', 'superTypeArguments'].includes(k)) {
        const v = x[k];
        if (v && typeof v === 'object') walk(v, x);
      }
    if (named !== null) fn.pop();
  };
  walk(r.program.body, null);
  if (!mine.length) continue;
  // Of two starts at one spot the outer (added first) goes first; of two ends the inner one; ends before starts.
  const order = ins.map((v, i) => [...v, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1] || (a[1] ? a[3] - b[3] : b[3] - a[3]));
  let o = '',
    last = 0;
  for (const [at, , s] of order) {
    o += text.slice(last, at) + s;
    last = at;
  }
  o += text.slice(last);
  const head = o.startsWith('#!') ? o.indexOf('\n') + 1 : 0;
  o = o.slice(0, head) + DEF + o.slice(head);
  const again = parseSync(file, o);
  if (again.errors.length) {
    console.log('PMSKIP', file, again.errors[0].message);
    skipped++;
    continue;
  }
  table.push(...mine);
  if (!dry) fs.writeFileSync(path.join(ROOT, file), o);
}
fs.writeFileSync(process.env.PM_TABLE ?? '/tmp/pm-table.json', JSON.stringify(table));
console.log(
  'PMPLANT',
  files.length,
  'files',
  table.length,
  'points',
  skipped,
  'skipped',
  require('node:crypto').createHash('sha256').update(JSON.stringify(table)).digest('hex').slice(0, 12),
);
