export function settle(shown: readonly string[], found: readonly string[], cursor: number): string[] {
  const still = new Set(found);
  const kept = shown.slice(0, cursor < 0 ? shown.length : cursor + 1).filter((key) => still.has(key));
  const placed = new Set(kept);
  return [...kept, ...found.filter((key) => !placed.has(key))];
}

export const sameKeys = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((key, at) => key === b[at]);

export function runsOf<Row extends { group: string }>(rows: readonly Row[]): { group: Row['group']; rows: Row[] }[] {
  const runs: { group: Row['group']; rows: Row[] }[] = [];
  for (const row of rows) {
    const last = runs.at(-1);
    if (last?.group === row.group) last.rows.push(row);
    else runs.push({ group: row.group, rows: [row] });
  }
  return runs;
}
