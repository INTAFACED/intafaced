import { describe, expect, it, vi } from 'vitest';
import type { ControlService } from '../control/service.js';
import { createFounderAuthority } from '../founder-authority.js';
import { createPayNamespaces } from './index.js';






const identity = { identityUrl: 'https://identity.invalid', serviceSecret: 's'.repeat(32) };

function build(fetcher: typeof fetch) {
  return createPayNamespaces({ founderAuthority: createFounderAuthority({ ...identity, fetcher }) });
}






describe('G7: static inventory of founder-only procedures', () => {


  it('founderAdmin.approvals.destination is a mutation, so a reveal is not a cacheable query', () => {
    const typeOf = (routerValue: unknown) =>
      (routerValue as { _def: { procedures: Record<string, { _def: { type: string } }> } })._def.procedures[
        'founderAdmin.approvals.destination'
      ]!._def.type;
    expect(typeOf(build(vi.fn()))).toBe('mutation');
    expect(
      typeOf(
        createPayNamespaces({
          founderAuthority: createFounderAuthority({ ...identity, fetcher: vi.fn() }),
          control: {} as ControlService,
        }),
      ),
    ).toBe('mutation');
  });



});


