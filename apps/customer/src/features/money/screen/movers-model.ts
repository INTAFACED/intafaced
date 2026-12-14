import { dec } from './deps';
import type { MoneyRow, MoneyView } from './portfolio-source';

export interface CoinMovers {
  best: MoneyRow[];
  worst: MoneyRow[];
  flat: MoneyRow[];
  unranked: string[];
}

const MOVERS_PER_SIDE = 3;

export function moversOf(view: Pick<MoneyView, 'rows'>, perSide = MOVERS_PER_SIDE): CoinMovers {
  const ranked: Array<{ row: MoneyRow; move: bigint }> = [];
  const unranked: string[] = [];
  for (const row of view.rows) {
    if (row.class === 'cash' || row.usdValue === null) continue;
    const move = dec(row.changeRatio);
    if (move === null) unranked.push(row.asset);
    else ranked.push({ row, move });
  }
  const byMove = (a: { move: bigint }, b: { move: bigint }) => (a.move === b.move ? 0 : a.move > b.move ? -1 : 1);
  ranked.sort(byMove);
  return {
    best: ranked
      .filter((item) => item.move > 0n)
      .slice(0, perSide)
      .map((item) => item.row),
    worst: ranked
      .filter((item) => item.move < 0n)
      .reverse()
      .slice(0, perSide)
      .map((item) => item.row),
    flat: ranked.filter((item) => item.move === 0n).map((item) => item.row),
    unranked,
  };
}
