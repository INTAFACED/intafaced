import { beforeEach, describe, expect, it } from 'vitest';
import { withdrawalHoldAccount } from '../accounts.js';
import { MemoryLedger } from '../memory-ledger.js';
import { formatAmount, parseAmount as amt } from '../money.js';
import { IDEMPOTENCY_CONFLICT_CODE } from '../client.js';
import { recipes, type WithdrawInput } from './index.js';

const USER = '44444444-4444-4444-8444-444444444444';
const RAIL = 'crypto-native';

let ledger: MemoryLedger;

beforeEach(async () => {
  ledger = new MemoryLedger();
  await ledger.post(recipes.deposit({ userId: USER, assetId: 'USDT', amount: amt('300'), rail: RAIL, railRef: 'in-1' }));
});

const bal = async (ref: Parameters<MemoryLedger['balance']>[0]) => formatAmount((await ledger.balance(ref)).amount);
const withFee = (withdrawalId: string, over: Partial<WithdrawInput> = {}): WithdrawInput => ({
  userId: USER,
  assetId: 'USDT',
  amount: amt('25'),
  fee: amt('1.5'),
  rail: RAIL,
  withdrawalId,
  ...over,
});

describe('a withdrawal with its quoted fee', () => {



  it('a retried hold with another fee or rail than the posted one is a conflict, not a replay', async () => {
    const w = withFee('w-8:0');
    await ledger.post(recipes.withdrawHold({ ...w, amount: amt('26.5'), fee: undefined }));
    await expect(ledger.post(recipes.withdrawHold(w))).rejects.toMatchObject({ code: IDEMPOTENCY_CONFLICT_CODE });
    await expect(ledger.post(recipes.withdrawHold({ ...w, amount: amt('26.5'), fee: undefined, rail: 'bank-sepa' }))).rejects.toMatchObject(
      {
        code: IDEMPOTENCY_CONFLICT_CODE,
      },
    );
    expect(await bal(withdrawalHoldAccount(USER, 'USDT', 'w-8:0'))).toBe('26.5');
  });




});
