import { expect, it, vi } from 'vitest';
import { profiled } from '../support/profile.js';
import { live, World } from './run.js';

vi.mock('../../src/files/pdf.js', () => ({ pdfOf: () => Buffer.from('a PDF') }));

it('profile', async () => {
  const met = new Map<string, number>();
  await profiled('worlds', async () => {
    for (let seed = 1; seed <= 25; seed++) {
      const world = new World(seed, met, { cuts: seed % 3 === 0 ? 0.4 : 0 });
      await world.inside(() => live(world, () => undefined));
    }
  });
  expect(met.size).toBeGreaterThan(0);
}, 600_000);
