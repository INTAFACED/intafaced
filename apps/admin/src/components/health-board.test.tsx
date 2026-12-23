import { describe, expect, it } from 'vitest';
import { moduleForPage } from '@/lib/modules';

describe('HealthBoard', () => {
  it('belongs to the module board, so a console with kill switches off does not show it', () => {
    expect(moduleForPage('/health')).toBe('killswitches');
  });
});
