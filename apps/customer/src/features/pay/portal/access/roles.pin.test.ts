import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CAPABILITIES, ROLE_CAPABILITIES } from './capabilities';

const source = fileURLToPath(new URL('../../../../../../../services/svc-pay/src/merchant-ops/roles.ts', import.meta.url));
const roles = ['owner', 'admin', 'finance', 'developer', 'viewer'] as const;

describe.skipIf(!existsSync(source))('the copied role table matches services/svc-pay/src/merchant-ops/roles.ts', () => {
  it('holds the same permissions for every role', async () => {
    const real = (await import(/* @vite-ignore */ source)) as {
      MERCHANT_PERMISSIONS: readonly string[];
      roleHasPermission: (role: string, permission: string) => boolean;
    };
    for (const permission of real.MERCHANT_PERMISSIONS) expect(CAPABILITIES as readonly string[], permission).toContain(permission);
    for (const role of roles)
      for (const permission of real.MERCHANT_PERMISSIONS)
        expect(ROLE_CAPABILITIES[role].has(permission as never), `${role} ${permission}`).toBe(real.roleHasPermission(role, permission));
  }, 30_000);
  it('holds no permission that main does not have', async () => {
    const real = (await import(/* @vite-ignore */ source)) as { MERCHANT_PERMISSIONS: readonly string[] };
    for (const role of roles)
      for (const held of ROLE_CAPABILITIES[role]) expect(real.MERCHANT_PERMISSIONS, `${role} ${held}`).toContain(held);
  }, 30_000);
});
