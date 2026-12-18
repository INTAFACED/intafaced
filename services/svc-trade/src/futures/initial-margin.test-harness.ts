import { parseAmount, type Amount } from '@intafaced/ledger-client';

export const TEST_MAX_LEVERAGE = '10';
export const TEST_MAX_LEVERAGE_AMOUNT: Amount = parseAmount(TEST_MAX_LEVERAGE);
