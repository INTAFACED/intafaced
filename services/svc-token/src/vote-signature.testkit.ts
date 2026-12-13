import type { WalletSignatureVerify } from '@intafaced/contracts';
import type { VoteSignaturePort } from './vote-signature.js';

export const TEST_VOTE_SIGNATURE = `0x${'ab'.repeat(65)}` as const;
const TEST_VOTE_SIGNER = `0x${'cd'.repeat(20)}` as const;

export function testVoteSignatures(answer?: WalletSignatureVerify | null): VoteSignaturePort & {
  asked: Array<{ userId: string; message: string; signature: string }>;
} {
  const asked: Array<{ userId: string; message: string; signature: string }> = [];
  return {
    asked,
    async verify(input) {
      asked.push(input);
      if (answer !== undefined) return answer;
      return input.signature === TEST_VOTE_SIGNATURE ? { state: 'linked', address: TEST_VOTE_SIGNER } : { state: 'not_linked' };
    },
  };
}
