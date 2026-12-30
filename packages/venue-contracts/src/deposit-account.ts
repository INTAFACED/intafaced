/**
 * Where one wallet can have several accounts, one in the place of the other, the chain says only which wallet paid. So the payment itself says which
 * account it was confirmed for: 32 bytes behind the transfer, which the token ignores. Whatever happens between the press and the block, and however
 * long the wallet takes to sign, it still says the same. Only an exchange whose route has `namesAccount` reads it: practice, on its TEST chain.
 */

/** "intafaced practice run #", 24 bytes. The number of the account fills the other eight. */
const MARK = '696e746166616365642070726163746963652072756e2023';

/** `transfer`: the whole call of the token. */
export function withDepositAccount(transfer: string, account: string): string {
  if (!/^[1-9]\d{0,17}$/.test(account)) throw new Error(`a deposit names an account by its number, got ${JSON.stringify(account)}`);
  return `${transfer}${MARK}${BigInt(account).toString(16).padStart(16, '0')}`;
}

/**
 * The account that a transaction names for this transfer. Null: it names none, as a payment from anywhere else. "0", which no account has: it wants to
 * name one, and what stands there is broken off.
 */
export function depositAccountIn(input: string, transfer: string): string | null {
  const start = `${transfer.slice(2)}${MARK}`.toLowerCase();
  const at = input.toLowerCase().indexOf(start);
  if (at < 0) return null;
  const number = input.slice(at + start.length, at + start.length + 16);
  return /^[0-9a-f]{16}$/i.test(number) ? BigInt(`0x${number}`).toString() : '0';
}
