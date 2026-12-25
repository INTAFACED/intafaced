/** Desk watches the active wallet to keep receipts and positions with their owner. Reading it must not load account actions. */
import { createEmbeddedWalletApi, embeddedWalletClient } from '../../../features/protocol/plain';
import type { ApiClient } from '../../../shared/api';
import type { Wallets } from '../../plug/person';
import { walletNow } from '../services';
import { map } from '../store';
import { isOurs } from '../wallet';
import type { MadeBefore, WalletsDeps } from './wallets';

export const NONE = 'No wallet can be made here right now.';
const opensWith = (provider: NonNullable<MadeBefore['provider']>): 'passkey' | 'sign-in' => (provider.noPasskey ? 'sign-in' : 'passkey');
/** Who signs for it, or null when nothing here can. */
export const clientOf = ({ provider, wallet }: MadeBefore, own: NonNullable<MadeBefore['wallet']>, api: () => ApiClient) =>
  provider?.id === own.provider ? embeddedWalletClient(provider, wallet, createEmbeddedWalletApi(api()).read) : null;

export function walletList({ api, said, mine }: Pick<WalletsDeps, 'api' | 'said' | 'mine'>) {
  return mine((get) =>
    map(get(said), (it): Wallets => {
      const { provider, wallet } = it;
      const { wallets: found, status, connected, address } = get(walletNow);
      const held = status === 'connected' ? connected?.provider : undefined;
      const client = provider && embeddedWalletClient(provider);
      return {
        made: wallet && {
          address: wallet.address,
          keptBy: provider && !provider.test && provider.id === wallet.provider ? provider.displayName : null,
          opens: provider ? opensWith(provider) : 'passkey',
          // A passkey is what gives either out, so a wallet without one has neither to give.
          backup:
            provider && !provider.noPasskey && clientOf(it, wallet, api)
              ? [
                  ...(provider.capabilities.recovery ? (['second passkey'] as const) : []),
                  ...(provider.capabilities.export ? (['key'] as const) : []),
                ]
              : [],
          backedUp: it.backedUpAt ? Date.parse(it.backedUpAt) : null,
          since: Date.parse(wallet.createdAt),
        },
        make: provider && client ? { opens: opensWith(provider) } : { no: NONE },
        ...(it.second ? { second: true as const } : {}),
        here: found.map((one) => ({
          id: one.info.uuid,
          name: one.info.name,
          picture: isOurs(one) ? null : one.info.icon || null,
          ours: isOurs(one),
          used: one.provider === held,
        })),
        used: held ? address : null,
      };
    }),
  );
}
