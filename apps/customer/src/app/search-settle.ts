export function settle(shown: readonly string[], found: readonly string[], cursor: number): string[] {
  const stillFound = new Set(found);
  const rows = shown.filter((key) => stillFound.has(key));
  const placed = new Set(rows);
  const under = cursor < 0 ? undefined : shown[cursor];
  const cursorAt = under === undefined ? rows.length - 1 : placed.has(under) ? rows.indexOf(under) : Math.min(cursor, rows.length) - 1;
  found.forEach((key, at) => {
    if (placed.has(key)) return;
    const before = at === 0 ? -1 : rows.indexOf(found[at - 1]!);
    rows.splice(Math.max(before, cursorAt) + 1, 0, key);
    placed.add(key);
  });
  return rows;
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
