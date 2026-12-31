/** The accounts beside their own that the exchange lists for the open wallet, in small letters. An idea trades on one of these. */
import { own } from '../account';

export const walletAccounts = own<readonly string[]>(
  (one) => `next-wallet-accounts:${one}`,
  async (from, one, signal) => {
    const listed = await from.subAccounts(one, signal);
    return listed.ok
      ? { ok: true, data: { value: listed.data.value.map(({ subAccount }) => subAccount.toLowerCase()), asOf: listed.data.asOf } }
      : listed;
  },
  30_000,
);
