import { describe, expect, it } from 'vitest';
import { academyProgrammeCertId, academyProgrammesInputSchema, academySaveProgrammeInputSchema } from './academy-programmes.js';

const save = {
  slug: 'trader-path',
  title: 'Trader path',
  summary: '',
  courseSlugs: ['markets', 'builder'],
  expectedRevision: null,
  reason: 'a programme',
};

describe('academy programmes (AC-programmes-01)', () => {
  it('a save names published learning-path courses once each, with a reason and an address of at most 48 characters', () => {
    expect(academySaveProgrammeInputSchema.safeParse(save).success).toBe(true);
    for (const bad of [
      { ...save, courseSlugs: ['markets', 'markets'] },
      { ...save, courseSlugs: ['a-course-staff-made'] },
      { ...save, slug: 'x'.repeat(49) },
      { ...save, slug: 'Trader Path' },
      { ...save, reason: ' ' },
      { ...save, extra: true },
    ])
      expect(academySaveProgrammeInputSchema.safeParse(bad).success).toBe(false);
  });

  it('a programme certificate id fits a certificate id, and a list read needs a limit', () => {
    expect(academyProgrammeCertId('x'.repeat(48)).length).toBeLessThanOrEqual(64);
    expect(academyProgrammesInputSchema.safeParse({}).success).toBe(false);
    expect(academyProgrammesInputSchema.safeParse({ limit: 201 }).success).toBe(false);
  });
});
