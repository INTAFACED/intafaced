import { describe, expect, it } from 'vitest';
import { consoleCopy } from './console-copy';

describe('Admin-local transport copy preserves the shared fallback', () => {
  it.each([
    ['en', 'Module writes unavailable'],
    ['es', 'Cambios de módulos no disponibles'],
    ['fr', 'Modification des modules indisponible'],
  ] as const)('has distinct%s action refusal', (locale, expected) => {
    expect(consoleCopy('admin.console.transport.title', {}, locale)).toBe(expected);
    expect(consoleCopy('admin.console.transport.credential.fact', {}, locale)).not.toContain('can freeze');
    expect(consoleCopy('admin.console.nonexistent', {}, locale)).toBe('admin.console.nonexistent');
  });
});
