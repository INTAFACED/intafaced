// Puts one mistake on purpose into this throwaway copy, to see whether the stories find it.
import { readFileSync, writeFileSync } from 'node:fs';
const SRC = 'services/svc-savings/src/';
const PLANTS = {
  off: [
    ['holding.ts', '  picture.plan.off_at === null &&\n', ''],
    ['moves.ts', '  if (plan.off_at !== null)\n', '  if (plan.off_at !== null && position.worth > 0n)\n'],
    ['watch.ts', "AND (way = 'out' OR EXISTS (SELECT 1 FROM plans p WHERE p.id = m.plan_id AND p.off_at IS NULL)) ", ''],
  ],
  number: [['moves.ts', "move.way === 'in'\n      ? []", 'move.way !== null\n      ? []']],
  newest: [['watch.ts', 'final.time >= move.before && !(await network.taken(move, final))', 'newest.time >= move.before']],
  freeze: [
    ['sender.ts', 'if (last !== undefined && !(await last())) return;', ''],
    ['watch.ts', "if (move.because !== 'level') return true;\n    const held", "if (move.because !== 'off') return true;\n    const held"],
  ],
  shares: [
    ['fills.ts', 'purse.free - unpromised(picture) - theirs', 'purse.free - unpromised(picture)'],
    ['fills.ts', 'BigInt(move.units) - sharesOf(before.filter((one) => one.move_id === move.id))', 'BigInt(move.units)'],
  ],
  least: [['fills.ts', 'toUnits(said.amount) < BigInt(row.least)', 'toUnits(said.amount) < 0n']],
  twice: [['holding.ts', 'const left = picture.position.pays - comingOut(picture);', 'const left = picture.position.pays;']],
};
for (const [file, from, to] of PLANTS[process.argv[2].replace(/-\d+$/, '')]) {
  const text = readFileSync(SRC + file, 'utf8');
  if (text.split(from).length !== 2) throw new Error(`${file}: not there once: ${from}`);
  writeFileSync(SRC + file, text.replace(from, to));
}
