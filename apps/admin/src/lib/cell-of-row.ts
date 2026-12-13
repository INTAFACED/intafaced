import type { CellValue, Row } from '@/lib/ops-desk';

export function cellOfRow(row: Row, key: string): CellValue | undefined {
  return row.cells.find((c) => c.key === key)?.value;
}
