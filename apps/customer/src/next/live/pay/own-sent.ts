/** What left each wallet of this person in the dollars that people are paid in, as the network's own list has it. */
import { createExplorerApi } from '../../../features/protocol/plain';
import { theirWallets } from '../money/reads';
import { api } from '../services';
import { readNow } from '../store';
import { ofUnits } from './may-sign';
import type { Sent } from './paid-at';

const PAGES = 10;
/** One that can't be read tells nothing. */
export async function ownSent(
  { chainId, token }: { readonly chainId: number; readonly token: string },
  open: string,
): Promise<readonly Sent[]> {
  const explorer = createExplorerApi(api.read()),
    all = new Set([open, ...theirWallets(readNow).map((one) => one.address)]);
  const lists = await Promise.all([...all].map((address) => explorer.addressTxsUpTo(PAGES, chainId, address)));
  return lists.flatMap((now) =>
    !now.ok
      ? []
      : now.data.rows.flatMap((row) =>
          row.status !== 'success'
            ? []
            : row.transfers.flatMap((one) =>
                one.direction === 'out' && one.token.address.toLowerCase() === token.toLowerCase()
                  ? [
                      {
                        hash: row.hash.toLowerCase(),
                        at: row.timestamp * 1000,
                        to: one.to.toLowerCase(),
                        amount: ofUnits(BigInt(one.amount)),
                      },
                    ]
                  : [],
              ),
        ),
  );
}
