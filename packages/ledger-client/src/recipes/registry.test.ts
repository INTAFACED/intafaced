import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { MemoryLedger } from '../memory-ledger.js';
import type { PostRequest } from '../types.js';
import { parseAmount } from '../money.js';
import { recipes } from './index.js';
import { RECIPE_SOCKETS } from './live-path-inventory.js';
import { recipePosterOver } from '../post-recipe-client.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

const CHARGEBACK_OPEN = {
  disputeId: 'dsp-registry',
  paymentId: 'pay-registry',
  merchantId: '33333333-3333-4333-8333-333333333333',
  merchantUserId: '44444444-4444-4444-8444-444444444444',
  assetId: 'USDT',
  rail: 'card-sandbox',
  fromClearing: parseAmount('10'),
  fromMerchantBalance: parseAmount('2.5'),
};
const CHARGEBACK_SHORTFALL = {
  disputeId: 'dsp-registry',
  paymentId: 'pay-registry',
  merchantId: CHARGEBACK_OPEN.merchantId,
  assetId: 'USDT',
  rail: 'card-sandbox',
  amount: parseAmount('3'),
};

type ChargebackPost = (ledger: unknown, input: unknown) => Promise<{ txId: string }>;

async function svcPayChargebackPosts(): Promise<Record<string, PostRequest>> {
  const pay = (await import(new URL('../../../../services/svc-pay/src/chargeback-ledger.ts', import.meta.url).href)) as Record<
    'postDisputeOpening' | 'postDisputeShortfall' | 'postDisputeWon' | 'postDisputeShortfallRecovered',
    ChargebackPost
  >;
  const posted: PostRequest[] = [];
  const book: Pick<MemoryLedger, 'post'> = {
    async post(request: PostRequest) {
      posted.push(request);
      const { idempotencyKey, module, reason, meta } = request;
      return {
        id: `tx-${posted.length}`,
        hash: `h-${posted.length}`,
        previousHash: null,
        postedAt: new Date(TEST_NOW_MS),
        idempotencyKey,
        module,
        reason,
        meta: meta ?? {},
        entries: [],
      };
    },
  };
  const ledger = { ...book, ...recipePosterOver(book) };
  const only = async (post: ChargebackPost, input: unknown): Promise<PostRequest> => {
    posted.length = 0;
    await post(ledger, input);
    expect(posted, 'each svc-pay chargeback door posts exactly one ledger request').toHaveLength(1);
    return posted[0]!;
  };
  return {
    chargebackOpen: await only(pay.postDisputeOpening, CHARGEBACK_OPEN),
    chargebackShortfall: await only(pay.postDisputeShortfall, CHARGEBACK_SHORTFALL),
    chargebackWon: await only(pay.postDisputeWon, CHARGEBACK_OPEN),
    chargebackShortfallRecovered: await only(pay.postDisputeShortfallRecovered, CHARGEBACK_SHORTFALL),
  };
}

describe('recipes registry', () => {
  it('RECIPES.md states the chargeback four as live and names the svc-pay post', async () => {
    const recipesDir = dirname(fileURLToPath(import.meta.url));
    const md = readFileSync(join(recipesDir, '..', '..', 'RECIPES.md'), 'utf8');
    expect(await svcPayChargebackPosts()).toEqual({
      chargebackOpen: recipes.chargebackOpen(CHARGEBACK_OPEN),
      chargebackShortfall: recipes.chargebackShortfall(CHARGEBACK_SHORTFALL),
      chargebackWon: recipes.chargebackWon(CHARGEBACK_OPEN),
      chargebackShortfallRecovered: recipes.chargebackShortfallRecovered(CHARGEBACK_SHORTFALL),
    });

    for (const name of ['chargebackOpen', 'chargebackShortfall', 'chargebackWon', 'chargebackShortfallRecovered'] as const) {
      expect(Object.keys(RECIPE_SOCKETS)).not.toContain(name);
    }

    const closure = md.split('\n').find((line) => line.includes('D26-P2-11 live-path closure'));
    expect(closure).toMatch(/every registry key is `live` \(production caller\) or an explicit §13 socket/);
    expect(closure).not.toMatch(/other than `chargebackOpen`/);
    expect(closure).not.toMatch(/not a §13 socket/);
    expect(closure).not.toMatch(/unwired/);
    expect(closure).toMatch(/`chargebackOpen`, `chargebackShortfall`, `chargebackWon`, and `chargebackShortfallRecovered` are live/);
    expect(closure).toMatch(/`chargebackOpen` is posted from `services\/svc-pay\/src\/chargeback-ledger\.ts`/);

    const sourceRow = md.split('\n').find((line) => line.includes('`src/recipes/chargeback.ts`'));
    expect(sourceRow).not.toMatch(/not wired|unwired/);
    expect(sourceRow).toMatch(/live/);
    expect(sourceRow).toMatch(/chargeback-ledger\.ts/);

    const note = md.split('\n').find((line) => line.startsWith('- **Chargeback**'));
    expect(note).not.toMatch(/unwired|not wired/);
    expect(note).toMatch(/are live/);
    expect(note).toMatch(/services\/svc-pay\/src\/chargeback-ledger\.ts/);

    expect(md).not.toMatch(/not a §13 socket/);
    const market = md.split('\n').find((line) => line.includes('**Market listing / premium fees**'));
    expect(market).toMatch(/§13 unwired \(D26-P1-M2\)/);
  });
});
