import type { Signer } from './sign.js';

/** What a file says about who signed it. A page, a CSV and a PDF all take it from here. */
export interface SignedBy {
  /** The first line under the title. Somebody at a bank who reads no further has to know who signs, and what it is worth. */
  readonly says: string;
  /** At the foot of every page. */
  readonly foot: string;
  /** Which key it was, and how to check it. */
  readonly how: string;
}

/** A clerk who reads "signed" could take it for an audit. */
const NO_AUDITOR = 'INTAFACED is not an auditor or an authority.';

export function signedBy({ label, test, keyId }: Pick<Signer, 'label' | 'test' | 'keyId'>, publicUrl: string): SignedBy {
  return {
    says: test
      ? `Signed by ${label}, but only with a TEST KEY. That proves nothing yet: anybody could have made this file. ${NO_AUDITOR}`
      : `Signed by ${label}. ${NO_AUDITOR}`,
    foot: test ? `Signed by ${label} with a TEST KEY, which proves nothing yet` : `Signed by ${label}`,
    how: `Signed by ${label} with ${test ? 'the TEST KEY' : 'the key'} ${keyId}.${test ? ' That proves nothing yet.' : ''} Anyone can check this file at ${publicUrl}/#check or with POST ${publicUrl}/v1/verify. Saving it again with another program breaks the signature.`,
  };
}
