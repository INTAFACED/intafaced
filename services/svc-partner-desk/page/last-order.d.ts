import type { OrderView, PrepareOrder, PreparedOrderView } from '@intafaced/partner-desk-contract';

export interface LastOrder {
  readonly key: string;
  readonly order: PrepareOrder;
  readonly id?: string;
}
export const inDoubt: (order: Pick<OrderView, 'state' | 'inDoubt'>) => boolean;
export function lastOrder(page: {
  readonly entries: { all(): LastOrder[]; set(key: string, entry: LastOrder): unknown; remove(key: string): unknown };
  readonly alone: <T>(run: () => Promise<T>) => Promise<T>;
  readonly api: (method: 'GET' | 'POST', path: string, body?: unknown, headers?: Record<string, string>) => Promise<unknown>;
  readonly newKey: () => string;
  readonly sign: (prepared: PreparedOrderView) => string | Promise<string>;
}): {
  unclear(): LastOrder | null;
  place(order: PrepareOrder): Promise<OrderView | null>;
  ask(): Promise<OrderView | null>;
  boughtNothing(): boolean;
  see(orders: readonly OrderView[]): OrderView | null;
  told(order: Pick<OrderView, 'id' | 'state' | 'inDoubt'>): void;
  letGo(key: string): void;
};
