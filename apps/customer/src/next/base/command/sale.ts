/** Selling a coin that lies in the wallet, as far as the command box needs it. Only an engine that can sell has it; where it is missing, the box doesn't offer it. */
import type { Dec, Plug } from '../../plug.ts';

export interface SaleAsk {
  asset: string;
  amount: Dec | 'all';
}
type Sells = { sale?: { look(ask: SaleAsk): { price: Dec | null; gets: Dec | null; problem: string | null } } };
export const saleOf = (plug: Plug): Sells['sale'] => (plug.money as (Plug['money'] & Sells) | undefined)?.sale;
