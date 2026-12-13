import { useState } from 'react';
import { createEmbeddedWalletApi } from './embedded-wallet-api';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import { clientRefusal, providerName, type useEmbeddedWallet } from './use-embedded-wallet';

export function useWalletBackup(own: ReturnType<typeof useEmbeddedWallet>) {
  const { t } = embeddedWalletCopy.useCopy();
  const { api, wallet, client, provider, once, setRefusal, setNotice } = own;
  const [exported, setExported] = useState<string | null>(null);
  const [backedUp, setBackedUp] = useState(false);
  const name = providerName(provider, t);

  const keepBackup = async (said: string | null) => {
    const kept = await createEmbeddedWalletApi(api).backedUp();
    setBackedUp(kept.ok && kept.data.backedUpAt !== null);
    const unkept = kept.ok ? null : t('backupUnkept');
    const words = [said, unkept].filter((line) => line !== null);
    if (words.length > 0) setNotice(words.join(' '));
  };

  const exportKey = () =>
    once(async () => {
      if (!wallet || !client) return;
      const result = await client.exportKey(wallet.providerWalletId);
      if (!result.ok) {
        setExported(null);
        return setRefusal(clientRefusal(result.failure, provider, t, result.nothingSent));
      }
      setExported(result.data.privateKey);
      await keepBackup(null);
    });

  const addRecovery = () =>
    once(async () => {
      if (!wallet || !client) return;
      const result = await client.addRecoveryPasskey(wallet.providerWalletId);
      if (!result.ok) return setRefusal(clientRefusal(result.failure, provider, t, result.nothingSent));
      await keepBackup(t('recoveryAdded', { provider: name, count: String(result.data.passkeys) }));
    });

  return { name, exported, hideExported: () => setExported(null), exportKey, addRecovery, backedUp };
}
