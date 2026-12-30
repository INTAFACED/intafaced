// prototype of the law over units
import { createRequire } from 'node:module'; import { readFileSync } from 'node:fs'; import { execSync } from 'node:child_process';
const app = `${process.env.REPO ?? '/home/nino/.t3/worktrees/intafaced/t3-dfedece8-0ad163fdf08f8ecc'}/apps/customer`;
const { parseSync } = await import(createRequire(app + '/package.json').resolve('vite'));
const files = execSync(`git ls-files src/next/ui src/next/live src/next/base`, { cwd: app, encoding: 'utf8' }).split('\n').filter((f) => /\.tsx?$/.test(f) && !/\.test\.|testkit|\/recorded\//.test(f));
const DOL = 'value result fee fees funding earned margin openProfit withdrawable equity free marginUsed notional profit made net total lost cost worth brings costs makes gets volume24h openInterest volume risk loss lossAt openNow openBefore perDay startEquity endEquity dollars whole mayLeave separateDollars inTrading held worst best buysCoins limit was'.split(' ');
const PRI = 'price entry mark exit trigger liquidation bid ask last high24h low24h index entryPrice markPrice triggerPrice stopPrice targetPrice breakEven limitPrice'.split(' ');
const SIZ = 'size filled baseSize quantity free'.split(' ').slice(0,4);
const SHA = 'share change24h move netPercent coinPercent distance maintenance rate covers slippage slip winRate'.split(' ');
const U = new Map([...DOL.map((x) => [x, 'dollars']), ...PRI.map((x) => [x, 'price']), ...SIZ.map((x) => [x, 'size']), ...SHA.map((x) => [x, 'share']), ['leverage', 'times'], ['maxLeverage', 'times']]);
const F = { cash: 'dollars', makes: 'dollars', gets: 'dollars', costs: 'dollars', usd: 'dollars', booked: 'dollars', priced: 'price', price: 'price', pct: 'share', percent: 'share', many: 'size', size: 'size' };
export function judge(file, code) {
  const out = []; const { program, errors } = parseSync(file, code); if (errors.length) return ['syntax'];
  const line = (n) => code.slice(0, n.start).split('\n').length;
  const unit = (n) => { if (!n) return null; switch (n.type) {
    case 'ParenthesizedExpression': case 'TSNonNullExpression': case 'TSAsExpression': case 'ChainExpression': return unit(n.expression);
    case 'MemberExpression': return n.computed ? null : (U.get(n.property.name) ?? null);
    case 'LogicalExpression': return n.operator === '??' ? unit(n.left) ?? unit(n.right) : unit(n.right);
    case 'ConditionalExpression': return unit(n.consequent) ?? unit(n.alternate);
    case 'CallExpression': { const f = n.callee.name; if (/^(neg|abs|round|sub|add|min|max|noBetter|noLess|plain|cut|toStep)$/.test(f)) return n.arguments.map(unit).find(Boolean) ?? null; return null; }
  } return null; };
  const walk = (n) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(walk);
    if (n.type === 'CallExpression') { const f = n.callee.name ?? n.callee.property?.name;
      if (Object.hasOwn(F, f)) { const all = n.arguments.map(unit); const u = f === 'priced' ? all[1] : all[0]; if (u && u !== F[f]) out.push(`${file}:${line(n)} ${f} is given ${u}: ${code.slice(n.start, n.end).replace(/\s+/g, ' ').slice(0, 90)}`); }
      if (/^(add|sub|cmp|min|max)$/.test(f)) { const us = [...new Set(n.arguments.map(unit).filter(Boolean))]; if (us.length > 1) out.push(`${file}:${line(n)} ${f} of ${us}: ${code.slice(n.start, n.end).replace(/\s+/g, ' ').slice(0, 90)}`); } }
    for (const k in n) if (k !== 'type' && k !== 'parent') walk(n[k]); };
  walk(program); return out; }
if (process.argv[2] === 'clean') { const t = Date.now(); let all = []; for (const f of files) all.push(...judge(f, readFileSync(`${app}/${f}`, 'utf8'))); console.log(all.join('\n')); console.log(all.length, files.length, 'files', Date.now() - t, 'ms'); }
