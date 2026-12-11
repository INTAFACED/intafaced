import { describe, expect, it } from 'vitest';
import { assertSigningAgrees } from './cross-check.js';
import { userSetAbstractionAction } from './signing.js';



describe('the runtime cross-check refuses any disagreement', () => {
  const action = {
    type: 'order',
    orders: [{ a: 1, b: true, p: '2000', s: '0.5', r: false, t: { limit: { tif: 'Gtc' } } }],
    grouping: 'na',
  };



  it('a mode switch (userSetAbstraction): both builds agree for every mode, and a changed mode or account is refused', async () => {
    const user = '0x2222222222222222222222222222222222222222';
    for (const abstraction of ['disabled', 'unifiedAccount', 'portfolioMargin'] as const) {
      const built = userSetAbstractionAction({ user, abstraction, nonce: 1700000000000n, signatureChainId: '0x14a34' });
      await expect(
        assertSigningAgrees({ action: built.action, vaultAddress: null, nonce: '1700000000000', typedData: built.typedData }),
      ).resolves.toBeUndefined();
    }
    const { action, typedData } = userSetAbstractionAction({
      user: user,
      abstraction: 'unifiedAccount',
      nonce: 1700000000000n,
      signatureChainId: '0x14a34',
    });
    await expect(
      assertSigningAgrees({ action: { ...action, abstraction: 'portfolioMargin' }, vaultAddress: null, nonce: '1700000000000', typedData }),
    ).rejects.toThrow(/field abstraction differs/);
    await expect(
      assertSigningAgrees({
        action: { ...action, user: '0x3333333333333333333333333333333333333333' },
        vaultAddress: null,
        nonce: '1700000000000',
        typedData,
      }),
    ).rejects.toThrow(/field user differs/);
  });
});
