import { isExplicitDevOrTest } from '@intafaced/config';
import { OPS_VALUATION_PRICES } from '@intafaced/contracts/ops-public-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import type { ValuationPrices } from '@intafaced/contracts';
import { router } from '@intafaced/contracts/trpc';
import { VALUATION_PRICES_UNSET, valuationPriceSchema, valuationPricesOutputSchema } from '@intafaced/contracts/valuation-prices';

const VALUATION_TEST_PRICES_OUTSIDE_TEST = 'ops.valuation_test_prices_outside_test' as const;
const VALUATION_TEST_SOURCE = "INTAFACED's beta price list";

export function valuationPricesFromEnv(
  raw: string | undefined,
  env: { readonly APP_ENV?: string; readonly NODE_ENV?: string },
  now: () => Date = () => new Date(),
): ValuationPrices {
  const text = raw?.trim() ?? '';
  if (text === '') return { published: false, code: VALUATION_PRICES_UNSET };
  if (!isExplicitDevOrTest(env.APP_ENV) || env.NODE_ENV === 'production') {
    throw new Error(
      `${VALUATION_TEST_PRICES_OUTSIDE_TEST}: OPS_VALUATION_TEST_PRICES is a TEST price list and runs only with APP_ENV exactly dev or test`,
    );
  }
  const prices = text.split(',').map((entry) => {
    const [asset, usd, extra] = entry.split('=').map((part) => part.trim());
    const parsed = valuationPriceSchema.safeParse({ asset, usd });
    if (extra !== undefined || !parsed.success) {
      throw new Error(`OPS_VALUATION_TEST_PRICES is not a valid TEST price list: "${entry.trim()}" is not ASSET=usd`);
    }
    return parsed.data;
  });
  return valuationPricesOutputSchema.parse({
    published: true,
    test: true,
    source: VALUATION_TEST_SOURCE,
    asOf: now().toISOString(),
    prices,
  });
}

export function createValuationPricesRouter(prices: ValuationPrices) {
  return router({
    prices: mountRecord(
      OPS_VALUATION_PRICES,
      () => prices,
      () => undefined,
    ),
  });
}
