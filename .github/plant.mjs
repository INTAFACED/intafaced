// Puts one mistake on purpose into this throwaway copy, to see whether the tests find it.
import { readFileSync, writeFileSync } from 'node:fs';
const SRC = 'services/svc-savings/src/';
const PLANTS = {
  awake: [['moves.ts', ' && rested && isAwake)', ' && rested)']],
  news: [['moves.ts', 'return isNews || (since', 'return (since']],
  since: [['moves.ts', '(since !== undefined && ended > since)', 'false']],
};
for (const [file, from, to] of PLANTS[process.argv[2]]) {
  const text = readFileSync(SRC + file, 'utf8');
  if (text.split(from).length !== 2) throw new Error(`${file}: not there once: ${from}`);
  writeFileSync(SRC + file, text.replace(from, to));
}
