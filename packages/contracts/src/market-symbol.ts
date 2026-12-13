import { z } from 'zod';

const PART = '[A-Za-z0-9._]{1,32}';
const DEX = '[a-z0-9]{1,16}:';
const OURS = '[A-Za-z0-9._-]{1,32}\\/[A-Za-z0-9._:-]{1,32}';
const VENUE = `(?:${DEX})?${PART}-${PART}(?:@\\d{1,6})?`;
const BASE_ALONE = '[A-Za-z0-9._:-]{1,32}';

export const MARKET_SYMBOL_PATTERN = new RegExp(`^(?:${OURS}|${VENUE})$`);
export const LINKED_MARKET_SYMBOL_PATTERN = new RegExp(`^(?:${OURS}|${VENUE}|${BASE_ALONE})$`);

export const marketSymbolSchema = z.string().regex(MARKET_SYMBOL_PATTERN, 'symbol');
export type MarketSymbol = z.infer<typeof marketSymbolSchema>;

export const linkedMarketSymbolSchema = z.string().regex(LINKED_MARKET_SYMBOL_PATTERN, 'symbol');
