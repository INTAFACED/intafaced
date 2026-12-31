import type { DeskView, StatementView } from '@intafaced/partner-desk-contract';

export interface Day {
  readonly date: string;
  readonly view: StatementView;
  readonly first: StatementView | undefined;
}
export function dayBook(needs: {
  readonly api: (method: string, path: string) => Promise<unknown>;
  readonly now: () => number;
}): (
  id: string,
  span: (desk: DeskView) => { first: number; last: number },
  wanted?: () => boolean,
) => Promise<{ desk: DeskView; days: Day[] } | null>;
