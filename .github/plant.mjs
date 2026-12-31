// Puts one mistake on purpose into this throwaway copy, to see whether the tests find it.
import { readFileSync, writeFileSync } from 'node:fs';
const SRC = 'services/svc-savings/src/';
const PLANTS = {
  settled: [['spoken.ts', 'pays !== null && settled.has(pays) ? 0n', 'pays !== null && settled.has(need) ? 0n']],
  came: [['spoken.ts', '(f.came_at IS NULL OR ${isFresh(app, db, db`f.came_at`)})', '${isFresh(app, db, db`f.created_at`)}']],
  heir: [
    [
      'moves.ts',
      "one.way === 'out' && BigInt(one.least) >= least && BigInt(one.units) <= units",
      "one.way === 'out' && least > 0n && units > 0n",
    ],
  ],
  off: [['watch.ts', "p.off_at IS NOT NULL AND m.way = 'in'\n", "p.off_at IS NOT NULL AND m.way = 'none'\n"]],
  landed: [
    ['fills.ts', 'if (why !== null) return', "if (why !== null && said.state !== 'arrived' && said.state !== 'done') return"],
    [
      'spoken.ts',
      'WHEN m.gave_up IS NOT NULL OR m.over IS NOT NULL THEN false',
      'WHEN r.run IS NULL AND (m.gave_up IS NOT NULL OR m.over IS NOT NULL) THEN false',
    ],
  ],
  late: [['fills.ts', ': wanted(canLeave(app, picture, late))', ': wanted(canLeave(app, picture, []))']],
  thaw: [['moves.ts', "return isNews || (since !== undefined && ended > since) ? 'frozen' : null;", 'return null;']],
};
for (const [file, from, to] of PLANTS[process.argv[2]]) {
  const text = readFileSync(SRC + file, 'utf8');
  if (text.split(from).length !== 2) throw new Error(`${file}: not there once: ${from}`);
  writeFileSync(SRC + file, text.replace(from, to));
}
