// Lists every place where one plausible one-line fault can stand, type-checked. node .faults/sites.mjs <repo> <out.json>
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
const [repo, out] = process.argv.slice(2);
const req = createRequire(`${repo}/node_modules/.pnpm/typescript@6.0.3/node_modules/typescript/package.json`);
const ts = req('typescript');
const app = `${repo}/apps/customer`;
const cfg = ts.getParsedCommandLineOfConfigFile(`${app}/tsconfig.json`, { noEmit: true, incremental: false }, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw d; } });
const files = execSync(`git ls-files 'src/next/ui/glass' 'src/next/ui/desk' 'src/next/ui/phone' 'src/next/ui/columns' 'src/next/live'`, { cwd: app, encoding: 'utf8' }).split('\n')
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|testkit|\/recorded\//.test(f))
  .filter((f) => !process.env.STRATUM || PREFIX(f) === process.env.STRATUM.split(' ')[0])
  // the five that are not for this job: sending, money that moves, sign-in, whose data, what is reached
  .filter((f) => !/live\/(orders\/|moves\/sending|you\/|copy\/shared-account|act\.|access|account\.|from-wallet|wallet|door|pay|services|store|kept|remembered|next-door|replay|recorded|lab|say\/)/.test(f));
const over = new Map();
const host = {
  getScriptFileNames: () => files.map((f) => `${app}/${f}`), getScriptVersion: (f) => String(over.get(f)?.v ?? 0),
  getScriptSnapshot: (f) => { const t = over.get(f)?.t ?? ts.sys.readFile(f); return t === undefined ? undefined : ts.ScriptSnapshot.fromString(t); },
  getCurrentDirectory: () => app, getCompilationSettings: () => cfg.options, getDefaultLibFileName: ts.getDefaultLibFilePath,
  fileExists: ts.sys.fileExists, readFile: ts.sys.readFile, readDirectory: ts.sys.readDirectory, directoryExists: ts.sys.directoryExists, getDirectories: ts.sys.getDirectories, realpath: ts.sys.realpath,
};
const ls = ts.createLanguageService(host);
const program = ls.getProgram(), checker = program.getTypeChecker();
const UNREAD = /\b(un)?read\b|unknown|not known|couldn|can’t be|not checked|checking|reading|^–$|^…$|unconfirmed/i;
const FMT = /^(cash|money|pct|percent|price|priced|many|size|makes|gets|costs|usd|exact|booked|dollars|short|compact|exactly|signed|centsTo|cut|formatPrice|formatMoney|num|fmt.*|moneyOf|of(Price|Money))$/;
function PREFIX(f) { return f.includes('/ui/') ? f.split('/ui/')[1].split('/')[0] : 'live'; }
const sites = [];
for (const f of files) {
  const sf = program.getSourceFile(`${app}/${f}`); if (!sf) continue;
  const text = sf.text;
  const add = (node, kind, op, to) => { const a = node.getStart(sf), b = node.end; if (text.slice(a, b) === to) return; sites.push({ file: f, folder: PREFIX(f), kind, op, a, b, line: sf.getLineAndCharacterOfPosition(a).line + 1, from: text.slice(a, b).slice(0, 400), to }); };
  const declText = (sym) => { const d = sym?.declarations?.[0]; return d?.type ? d.type.getText() : null; };
  const isDec = (t) => t && /^(Dec|Dec \| null|null \| Dec|Dec \| undefined)$/.test(t);
  const rawHasNull = (n) => { const t = checker.getTypeAtLocation(n); return (t.isUnion() ? t.types : [t]).some((x) => x.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)); };
  const inCondition = (n) => { let p = n; while (p.parent && !ts.isStatement(p)) { const q = p.parent; if ((ts.isIfStatement(q) && q.expression === p) || (ts.isConditionalExpression(q) && q.condition === p) || (ts.isBinaryExpression(q) && q.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && q.left === p)) return true; p = q; } return false; };
  const walk = (n) => {
    if (ts.isImportDeclaration(n) || ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return;
    // another source than the one beside it
    if (ts.isPropertyAccessExpression(n) && !inCondition(n) && !(ts.isCallExpression(n.parent) && n.parent.expression === n)) {
      const s = checker.getSymbolAtLocation(n.name), d = declText(s);
      if (isDec(d)) {
        const own = checker.getNonNullableType(checker.getTypeAtLocation(n.expression));
        for (const q of own.getProperties?.() ?? []) {
          const e = declText(q);
          if (q.name !== n.name.text && isDec(e) && (e === d || !/null|undefined/.test(e) || rawHasNull(n))) add(n, 'figure', 'swap', `${n.expression.getText(sf)}${n.questionDotToken ? '?.' : '.'}${q.name}`);
        }
      }
    }
    // what stood before in the place of what stands after
    if (ts.isPropertyAccessExpression(n) && /^(before|after)$/.test(n.name.text) && !inCondition(n)) {
      const to = n.name.text === 'after' ? 'before' : 'after';
      if (checker.getNonNullableType(checker.getTypeAtLocation(n.expression)).getProperty(to)) add(n.name, 'figure', 'before', to);
    }
    // another figure of the same place: a local one for the one beside it
    if (ts.isIdentifier(n) && ts.isCallExpression(n.parent) && n.parent.expression !== n && ts.isIdentifier(n.parent.expression) && (FMT.test(n.parent.expression.text) || /^(sub|add|neg|round|abs)$/.test(n.parent.expression.text)) && !inCondition(n)) {
      const type = checker.typeToString(checker.getTypeAtLocation(n));
      if (type === 'string')
        for (const other of checker.getSymbolsInScope(n, ts.SymbolFlags.BlockScopedVariable | ts.SymbolFlags.FunctionScopedVariable)) {
          const d = other.declarations?.[0];
          if (!d || d.getSourceFile() !== sf || other.name === n.text || d.pos > n.pos || other.name === other.name.toUpperCase()) continue;
          let fn = d.parent;
          while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
          if (!fn) continue;
          const own = d.type?.getText(sf) ?? '', from = d.initializer?.getText(sf) ?? '';
          if (/^Dec\b/.test(own) || /^(sub|add|neg|round|abs|mul|div)\(/.test(from) || (ts.isBindingElement(d) && /Dec/.test(checker.typeToString(checker.getTypeOfSymbolAtLocation(other, n)) + (declText(checker.getTypeAtLocation(d.parent).getProperty(d.propertyName?.getText(sf) ?? other.name)) ?? '')))) add(n, 'figure', 'local', other.name);
        }
    }
    // fewer digits than it is written with, or rounded the other way
    if (ts.isNumericLiteral(n) && ts.isCallExpression(n.parent) && !inCondition(n) && /^[1-8]$/.test(n.text)) {
      const f = n.parent.expression.getText(sf).split('.').pop();
      if ((FMT.test(f) || /^(round|cut|toFixed)$/.test(f)) && n.parent.arguments.indexOf(n) === (f === 'toFixed' ? 0 : 1)) add(n, 'figure', 'places', String(Number(n.text) - 1));
    }
    if (ts.isStringLiteral(n) && /^(floor|ceil)$/.test(n.text) && ts.isCallExpression(n.parent)) add(n, 'figure', 'places', n.text === 'floor' ? `'ceil'` : `'floor'`);
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const name = n.expression.text, A = n.arguments.map((x) => x.getText(sf));
      const fromDec = () => /dec(\.ts)?'?$/.test(checker.getSymbolAtLocation(n.expression)?.declarations?.[0]?.parent?.parent?.parent?.moduleSpecifier?.text ?? '');
      if (!inCondition(n) && fromDec()) {
        if (name === 'sub' && A.length === 2) { add(n, 'figure', 'sign', `sub(${A[1]}, ${A[0]})`); add(n, 'figure', 'before', A[0]); }
        if (name === 'neg') add(n, 'figure', 'sign', A[0]);
        if (name === 'add' && A.length === 2 && !n.arguments.some(ts.isSpreadElement)) { add(n, 'figure', 'sign', `sub(${A[0]}, ${A[1]})`); add(n, 'figure', 'before', A[0]); }
      }
      if (FMT.test(name) && checker.typeToString(checker.getTypeAtLocation(n)) === 'string' && !inCondition(n) && !(ts.isCallExpression(n.parent) && FMT.test(n.parent.expression.getText(sf))))
        {
          add(n, 'figure', 'digit', `${n.getText(sf)}.slice(0, -1)`);
          add(n, 'figure', 'digit', `${n.getText(sf)}.replace(/\\d(?=\\D*$)/, '')`);
          const k = name === 'priced' || A[0] === 'm' ? 1 : 0;
          if (A[k]) add(n, 'figure', 'digit', `${name}(${A.map((x, i) => (i === k ? `round(${x}, 0, 'half-up')` : x)).join(', ')})`);
        }
    }
    // told too early
    const NONE = ['None', '$0.00', 'Nothing yet', '0'];
    const says = (x) => { let y = false; const w = (m) => { if ((ts.isStringLiteralLike(m) || ts.isJsxText(m) || m.kind === ts.SyntaxKind.TemplateHead || m.kind === ts.SyntaxKind.TemplateTail) && UNREAD.test(m.text.trim())) y = true; if (ts.isIdentifier(m) && /^(LOADING|UNKNOWN|NOT_YET|Said|State|Unread|NotRead|Reading)$/.test(m.text)) y = true; ts.forEachChild(m, w); }; w(x); return y; };
    const tellsRead = (x) => /(Read|\.is|\bis) (===|!==) '(known|old|unknown|loading|unread|late)'|\bunread\b|!has\(|(===|!==|==|!=) (null|undefined)/.test(x.getText(sf));
    if (ts.isConditionalExpression(n) && tellsRead(n.condition)) {
      const [y, z] = [says(n.whenTrue), says(n.whenFalse)];
      if (y !== z) {
        const other = y ? n.whenFalse : n.whenTrue;
        add(n, 'state', 'branch', `(${other.getText(sf)})`);
        const e = /^\(?([\w.?!()[\]]+?) (===|!==|==|!=) (null|undefined)\)?$/.exec(n.condition.getText(sf));
        if (e) add(n, 'state', 'zero', `(${other.getText(sf).split(e[1]).join(`(${e[1]} ?? '0')`)})`);
      }
    }
    if (ts.isIfStatement(n) && !n.elseStatement && /return/.test(n.thenStatement.getText(sf)) && (says(n.thenStatement) || /(Read|\.is) (===|!==) '(known|unknown|loading|unread)'|\bunread\b/.test(n.expression.getText(sf)))) add(n, 'state', 'guard', '');
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && n.right.getText(sf).length < 80 && /(Read|\.is) (===|!==) '(known|unknown|loading|unread)'|\bunread\b/.test(n.right.getText(sf))) add(n, 'state', 'and', n.left.getText(sf));
    if (ts.isBinaryExpression(n) && /^(===|!==)$/.test(n.operatorToken.getText(sf)) && /(Read|\.is|\bis)$/.test(n.left.getText(sf)) && /^'(known|unread|unknown|loading|old)'$/.test(n.right.getText(sf))) add(n, 'state', 'known', (n.right.text === 'known') === (n.operatorToken.getText(sf) === '===') ? 'true' : 'false');
    const inCall = (m) => { for (let q = m.parent; q && !ts.isStatement(q); q = q.parent) if (ts.isCallExpression(q)) return q.expression.getText(sf); return ''; };
    if ((ts.isStringLiteral(n) || ts.isJsxText(n) || ts.isNoSubstitutionTemplateLiteral(n)) && UNREAD.test(n.text.trim()) && !/^(unread|unknown|read|reading|loading|checking)$/.test(n.text) && /^([–…A-Z]|[a-z’]+ )/.test(n.text.trim()) && !ts.isLiteralTypeNode(n.parent) && !ts.isBinaryExpression(n.parent.parent) && !/^(no|refusal|stops|refuse|fail|Error)$/.test(inCall(n)) && !(ts.isBinaryExpression(n.parent) && /===|!==/.test(n.parent.operatorToken.getText(sf))))
      for (const none of NONE) { const said = n.text.trim(); add(n, 'state', 'word', ts.isJsxText(n) ? n.text.replace(said, () => none) : ts.isJsxAttribute(n.parent) ? `"${none}"` : `'${none}'`); }
    ts.forEachChild(n, walk);
  };
  walk(sf);
}
// one draw per place: the same span and op may carry several figures
const seed = Number(process.env.SEED ?? 1); let x = seed >>> 0;
const rnd = () => { x = (x + 0x6d2b79f5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const byPlace = new Map();
for (const s of sites) { const k = `${s.file}:${s.a}:${s.kind}`; (byPlace.get(k) ?? byPlace.set(k, []).get(k)).push(s); }
const places = [...byPlace.values()].sort((a, b) => (a[0].file + a[0].a < b[0].file + b[0].a ? -1 : 1));
console.log('sites', sites.length, 'places', places.length);
const PER = Number(process.env.PER ?? 40), picked = [];
const ONLY = process.env.STRATUM; // 'glass figure'
for (const folder of ['glass', 'desk', 'phone', 'columns', 'live']) for (const kind of ['figure', 'state']) {
  if (ONLY && ONLY !== `${folder} ${kind}`) continue;
  const pool = places.filter((p) => p[0].folder === folder && p[0].kind === kind);
  for (let k = pool.length - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [pool[k], pool[j]] = [pool[j], pool[k]]; }
  let n = 0, tried = 0, bad = 0;
  for (const p of pool) {
    if (n >= PER) break;
    const ways = [...new Set(p.map((y) => y.op))], way = ways[Math.floor(rnd() * ways.length)], q = p.filter((y) => y.op === way), s = q[Math.floor(rnd() * q.length)]; tried++;
    const path = `${app}/${s.file}`, t = ts.sys.readFile(path);
    over.set(path, { v: (over.get(path)?.v ?? 0) + 1, t: t.slice(0, s.a) + s.to + t.slice(s.b) });
    const broken = [...ls.getSyntacticDiagnostics(path), ...ls.getSemanticDiagnostics(path)].filter((d) => d.category === 1 && ![6133, 6192, 6196, 6198].includes(d.code)).length;
    over.set(path, { v: over.get(path).v + 1, t });
    if (broken) { bad++; continue; }
    picked.push({ id: `${folder[0].toUpperCase()}${kind[0]}${++n}`, ...s });
  }
  console.log(folder, kind, 'pool', pool.length, 'picked', n, 'tried', tried, 'type errors', bad);
}
writeFileSync(out, JSON.stringify(picked, null, 1));
