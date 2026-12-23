type PermitRefusal =
  | 'token_invalid'
  | 'spender_invalid'
  | 'amount_invalid'
  | 'amount_precision'
  | 'expiry_invalid'
  | 'domain_missing'
  | 'domain_mismatch'
  | 'decimals_invalid'
  | 'nonce_invalid';

export class PermitRefused extends Error {
  constructor(readonly code: PermitRefusal) {
    super(code);
  }
}

export interface PermitDomain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: string;
}

const AMOUNT = /^(\d+)(?:\.(\d+))?$/;

export function toBaseUnits(amount: string, decimals: number): bigint {
  const match = AMOUNT.exec(amount.trim());
  if (!match) throw new PermitRefused('amount_invalid');
  const fraction = (match[2] ?? '').replace(/0+$/, '');
  if (fraction.length > decimals) throw new PermitRefused('amount_precision');
  const units = BigInt(match[1] ?? '0') * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0');
  if (units <= 0n) throw new PermitRefused('amount_invalid');
  if (units >= 2n ** 256n) throw new PermitRefused('amount_invalid');
  return units;
}

export interface PermitInput {
  owner: string;
  token: string;
  spender: string;
  amount: string;
  expiresInMinutes: string;
}
