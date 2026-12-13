import { isExplicitDevOrTest, isProductionPosture } from '@intafaced/config';
import { parseAmount, type Amount } from '@intafaced/ledger-client';
import type { ReferencePriceSource } from './pricing.js';

const LOCAL_TEST_REFERENCE_ENV = 'LOCAL_TEST_P2P_REFERENCE_PRICES';
const LOCAL_TEST_REFERENCE_DOOR_ENV = 'LOCAL_TEST_P2P_REFERENCE_DOOR';

export interface LocalTestReferencePrices extends ReferencePriceSource {
  setPrice?: (pair: string, price: Amount | null) => void;
}

type Env = Record<string, string | undefined>;

class LocalTestReferenceRefusedError extends Error {
  constructor(readonly reasons: readonly string[]) {
    super(`${LOCAL_TEST_REFERENCE_ENV} refused: ${reasons.join('; ')}`);
    this.name = 'LocalTestReferenceRefusedError';
  }
}

export const PAIR = /^([A-Z0-9]{2,12})\/([A-Z]{3})$/;

export function createLocalTestReferencePrices(env: Env = process.env): LocalTestReferencePrices | undefined {
  const raw = env[LOCAL_TEST_REFERENCE_ENV];
  const doorRaw = env[LOCAL_TEST_REFERENCE_DOOR_ENV]?.trim().toLowerCase() ?? '';
  const hasPrices = raw !== undefined && raw.trim() !== '';
  const reasons: string[] = [];
  if (doorRaw !== '' && doorRaw !== 'off' && doorRaw !== 'on') reasons.push(`${LOCAL_TEST_REFERENCE_DOOR_ENV} must be unset, off or on`);
  const door = doorRaw === 'on';
  if (!hasPrices && !door && reasons.length === 0) return undefined;

  if (!isExplicitDevOrTest(env.APP_ENV)) reasons.push('APP_ENV must be exactly dev or test');
  if (env.NODE_ENV === 'production') reasons.push('NODE_ENV is production');
  if (isProductionPosture(env)) reasons.push('process is in production posture');

  const prices = new Map<string, Amount>();
  let parsed: unknown;
  if (hasPrices) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      reasons.push('it is not JSON');
    }
  }
  if (parsed !== undefined) {
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) reasons.push('it is not a map of pair to price');
    else {
      for (const [pair, value] of Object.entries(parsed)) {
        if (!PAIR.test(pair)) {
          reasons.push(`"${pair}" is not COIN/FIAT`);
          continue;
        }
        let amount: Amount | null = null;
        try {
          amount = typeof value === 'string' ? parseAmount(value) : null;
        } catch {
          amount = null;
        }
        if (amount === null || amount <= 0n) reasons.push(`the price for ${pair} is not a positive decimal string`);
        else prices.set(pair, amount);
      }
      if (prices.size === 0 && reasons.length === 0) reasons.push('it names no pair');
    }
  }
  if (reasons.length > 0) throw new LocalTestReferenceRefusedError(reasons);

  const doorPrices = new Map<string, Amount | null>();
  return {
    price: async (asset, fiatCurrency) => {
      const pair = `${asset}/${fiatCurrency}`;
      return doorPrices.has(pair) ? (doorPrices.get(pair) ?? null) : (prices.get(pair) ?? null);
    },
    ...(door
      ? {
          setPrice: (pair: string, price: Amount | null) => {
            if (!PAIR.test(pair)) throw new Error(`"${pair}" is not COIN/FIAT`);
            if (price !== null && price <= 0n) throw new Error(`the price for ${pair} is not positive`);
            doorPrices.set(pair, price);
          },
        }
      : {}),
  };
}
