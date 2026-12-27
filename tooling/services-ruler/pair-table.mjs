// before | after, side by side, from two result.json files
import fs from 'node:fs';
const [before, after] = process.argv.slice(2).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
const mid = (all) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)];
const row = (what, get) => {
  const [b, a] = [before, after].map(get);
  const list = (v) => (Array.isArray(v) ? v : [v]);
  const [mb, ma] = [mid(list(b)), mid(list(a))];
  console.log(`${what.padEnd(46)} ${list(b).join(' ').padEnd(28)} ${list(a).join(' ').padEnd(28)} ${((ma / mb) * 100).toFixed(0)}%`);
};
console.log(`${''.padEnd(46)} ${'before'.padEnd(28)} after`);
row('a new copy starts, ms', (r) => r.fresh.map((f) => f.ms));
row('  its processor ms', (r) => r.fresh.map((f) => Math.round(f.cpuMs)));
row('the set starts again, ms', (r) => r.restarts.map((f) => f.ms));
row('  its processor ms', (r) => r.restarts.map((f) => Math.round(f.cpuMs)));
row('memory, MB', (r) => r.memoryTotalMb);
for (const name of new Set([...Object.keys(before.memory), ...Object.keys(after.memory)])) row(`  ${name}`, (r) => r.memory[name]?.pssMb ?? 0);
if (!before.quiet) process.exit(0);
row('nobody there, processor ms a minute', (r) => r.quiet.map((q) => q.totalCpuMsPerMinute));
for (const name of Object.keys(before.quiet[0].cpuMsPerMinute)) row(`  ${name}`, (r) => r.quiet.map((q) => q.cpuMsPerMinute[name] ?? 0));
row('  database statements a minute', (r) => r.quiet.map((q) => Object.values(q.queriesPerMinute).reduce((a, b) => a + b, 0)));
row('  of the market it heard, MB a minute', (r) => r.quiet.map((q) => q.marketMbPerMinute));
row('  markets without a price', (r) => r.quiet.map((q) => q.marketsAway));
row('one desk open, processor ms a minute', (r) => r.desk.map((q) => q.totalCpuMsPerMinute));
for (const name of Object.keys(before.desk[0].cpuMsPerMinute)) row(`  ${name}`, (r) => r.desk.map((q) => q.cpuMsPerMinute[name] ?? 0));
row('  of the market it heard, MB a minute', (r) => r.desk.map((q) => q.marketMbPerMinute));
row('  markets without a price', (r) => r.desk.map((q) => q.marketsAway));
row('all questions once, ms (p50 each)', (r) => Math.round(r.questions.reduce((s, q) => s + q.p50, 0)));
row('  processor ms', (r) => Math.round(r.questions.reduce((s, q) => s + q.cpuMs, 0)));
row('  database questions', (r) => Math.round(r.questions.reduce((s, q) => s + q.queries, 0)));
row('  bytes', (r) => r.questions.reduce((s, q) => s + q.bytes, 0));
console.log('\nslowest questions: p50 / p95 / max ms, bytes');
for (const [who, r] of [['before', before], ['after', after]])
  for (const q of [...r.questions].sort((a, b) => b.p50 - a.p50).slice(0, 10)) console.log(who.padEnd(7), q.p50, q.p95, q.max, q.bytes, q.status, q.name);
const of = (r) => new Map(r.questions.map((q) => [q.name, q.status]));
const [sb, sa] = [of(before), of(after)];
console.log('\nanswered otherwise:', [...sb].filter(([n, s]) => sa.has(n) && sa.get(n) !== s).map(([n, s]) => `${n}: ${s} -> ${sa.get(n)}`).join(', ') || 'none');
