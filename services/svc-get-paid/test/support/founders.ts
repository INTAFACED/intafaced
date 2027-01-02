import { parseAmount } from '@intafaced/money-math';
import { releaseText } from '@intafaced/real-money-lock';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Human } from './world.js';

/** Two founders who are made up here, somebody who is none, and what the two sign. */
const founder = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST founder ${name}`)));
export const [one, other, stranger] = [founder('one'), founder('other'), founder('stranger')];
export const COMMIT = 'a'.repeat(40);
export const ENV = { APP_ENV: 'prod', REAL_MONEY_RELEASE_FILE: '/release.json', REAL_MONEY_FOUNDERS: `${one.address},${other.address}` };
export const signedBy = async (text: string, ...who: PrivateKeyAccount[]) =>
  JSON.stringify({ text, signatures: await Promise.all(who.map((f) => f.signMessage({ message: text }))) });
/** What the founders put their names under: this build, this seller, $500 at once and $510 in a day. */
export const releaseFor = (seller: Human, more: Partial<Parameters<typeof releaseText>[0]> = {}): string =>
  releaseText({
    commit: COMMIT,
    network: 'mainnet',
    allows: ['send'],
    accounts: [seller.wallet.address.toLowerCase()],
    largest: parseAmount('500'),
    largestPerDay: parseAmount('510'),
    endsAt: new Date(Math.floor(Date.now() / 1000) * 1000 + 30 * 86_400_000),
    ...more,
  });
