import { describe, expect, it } from 'vitest';
import { RUN_RESULT_MAX_BYTES } from '../runs/limit.js';
import { createMemoryRunRepository } from '../runs/memory-repository.js';
import { createMemoryStrategyRepository } from '../studio/memory-repository.js';
import { createMemoryLibraryRepository } from './memory-repository.js';
import { createLibrary } from './service.js';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const READER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SOURCE = 'oms.buy("BTC-USD", "0.01");';

async function setup(visibility: 'invite' | 'protected') {
  const strategies = createMemoryStrategyRepository();
  const repository = createMemoryLibraryRepository();
  const strategy = await strategies.create({
    accountId: OWNER,
    clientStrategyId: 'TEST',
    idempotencyKey: 'TEST',
    draft: {
      name: 'TEST strategy',
      language: 'javascript',
      source: SOURCE,
      cash: '10000',
      blocks: [{ side: 'buy', symbol: 'BTC-USD', qty: '0.01' }],
      modules: null,
      risk: { maxDrawdown: '500', maxNotional: '10000', kill: '100' },
      environment: 'paper',
      kind: 'paper',
      claimLabel: 'Paper — not live performance',
      live: false,
      simulated: true,
      releaseNote: '',
    },
  });
  const { id: listingId } = await repository.publish({
    key: `quant.listing:${strategy.id}:v1`,
    ownerId: OWNER,
    strategyId: strategy.id,
    strategyVersion: 1,
    runId: 'TEST',
    title: 'TEST listing',
    description: 'TEST',
    tags: ['trend'],
    visibility,
    licence: 'TEST licence',
    checklistVersion: 'TEST v1',
    at: new Date('2026-06-01T00:00:00.000Z'),
  });
  const library = createLibrary({
    library: repository,
    strategies,
    runs: createMemoryRunRepository(RUN_RESULT_MAX_BYTES),
    licences: ['TEST licence'],
    checklist: null,
    queuePageSize: async () => null,
    now: () => Date.parse('2026-06-01T00:00:00.000Z'),
  });
  const copies = async () => (await strategies.list({ accountId: READER, limit: 10 })).strategies.length;
  return { library, listingId, copies };
}

describe('who may read and copy a listed strategy', () => {
  // Catches: a stranger, or a person whose access was taken back, reading or copying an invite-only strategy.
  it('an invite-only listing opens for its owner and a person with a grant, until the grant is taken back', async () => {
    const { library, listingId, copies } = await setup('invite');
    const refused = { code: 'quant.listing_access_denied' };
    await expect(library.get(READER, listingId)).rejects.toMatchObject(refused);
    await library.request(READER, { listingId, seq: 0 });
    await expect(library.get(READER, listingId)).rejects.toMatchObject(refused);
    await expect(library.setAccess(READER, { listingId, userId: READER, seq: 1 }, 'grant')).rejects.toMatchObject({
      code: 'quant.listing_not_found',
    });

    await library.setAccess(OWNER, { listingId, userId: READER, seq: 1 }, 'grant');
    expect((await library.get(READER, listingId)).source).toBe(SOURCE);
    await library.setAccess(OWNER, { listingId, userId: READER, seq: 2 }, 'revoke');
    await expect(library.get(READER, listingId)).rejects.toMatchObject(refused);
    await expect(library.clone(READER, listingId)).rejects.toMatchObject(refused);
    expect(await copies()).toBe(0);
  });

  // Catches: a protected listing giving away its source, on its page or through a copy.
  it('a protected listing shows its source to its owner only and is never copied', async () => {
    const { library, listingId, copies } = await setup('protected');
    expect((await library.get(OWNER, listingId)).source).toBe(SOURCE);
    expect((await library.get(READER, listingId)).source).toBeNull();
    await expect(library.clone(READER, listingId)).rejects.toMatchObject({ code: 'quant.listing_source_protected' });
    expect(await copies()).toBe(0);
  });
});
