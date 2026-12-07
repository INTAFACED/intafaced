import { describe, expect, it } from 'vitest';
import { BUILT_IN_ROLES, permissionCatalogue } from './merchant-plat-org-permission-catalogue.js';
import { roleHasPermission } from './roles.js';

describe('M-plat-org-03 permission catalogue', () => {
  const catalogue = permissionCatalogue();
  const all = catalogue.areas.flatMap((a) => a.permissions);

  it('every dependency holds in the table: a role with the action also holds what it requires', () => {
    const withDeps = all.filter((p) => p.requires.length > 0);
    expect(withDeps.length).toBeGreaterThan(0);
    for (const p of withDeps) {
      for (const role of BUILT_IN_ROLES) {
        if (!roleHasPermission(role, p.key)) continue;
        for (const needed of p.requires) expect(roleHasPermission(role, needed)).toBe(true);
      }
    }
  });
});
