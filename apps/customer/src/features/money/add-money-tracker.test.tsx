import { describe, expect, it } from 'vitest';
import { walletDeliveryMessage } from './AddMoney';

describe('the add-money tracker', () => {
  describe('bought to the wallet (J-dex-protocol-05 #4)', () => {
    it('the message to sign is the one svc-bank checks, byte for byte', () => {
      expect(walletDeliveryMessage('AAAAAAAA-0000-4000-8000-000000000000', '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266')).toBe(
        [
          'INTAFACED buy to wallet',
          'Request: aaaaaaaa-0000-4000-8000-000000000000',
          'Wallet: 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
          'Signing this proves you control this wallet, so a purchase can be delivered to it. It moves no funds and approves nothing else.',
        ].join('\n'),
      );
    });
  });
});
