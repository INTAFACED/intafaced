import type { GetPaidPart } from './get-paid';

/** The till has no separate record of a payment. Both phones watch the same sale. */
export interface TillPart {
 readonly owner: { read(): string | null; watch(onChange: () => void): () => void };
 readonly sales: Pick<GetPaidPart, 'sale' | 'morning' | 'page' | 'urlOf' | 'make' | 'buy' | 'giveBack' | 'doing'>;
}
