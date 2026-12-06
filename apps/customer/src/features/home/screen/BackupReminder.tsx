import { useState } from 'react';
import { Button, ButtonLink } from '@intafaced/ui/lit';
import { useResource } from '../../../shared/resource';
import { useEmbeddedWalletAddress } from '../../protocol';
import { useSession } from '../../session';
import { venueApi } from '../../trade';
import { commandCopy } from './command-copy';
import { readDismissed, writeDismissed } from './started';

/** The start of every venue account's fills. */
const EPOCH = new Date(0).toISOString();

/**
 * J-wallet-22 #5: the reminder to back up the person's INTAFACED wallet, only once the venue reports their first trade from
 * it. It opens the wallet room, where the provider's own export and recovery are. "Later" puts it away on this device.
 */
export function BackupReminder() {
  const { userId } = useSession();
  const wallet = useEmbeddedWalletAddress();
  return userId && wallet ? <AfterFirstTrade key={userId} person={`backup:${userId}`} wallet={wallet} /> : null;
}

function AfterFirstTrade({ person, wallet }: { person: string; wallet: string }) {
  const { t } = commandCopy.useCopy();
  const { api } = useSession();
  const [away, setAway] = useState(() => readDismissed(person));
  const { resource } = useResource((signal) => venueApi(api).fills(wallet, EPOCH, signal), `home-backup:${wallet}`);
  if (away || resource.status !== 'ready' || resource.data.value.length === 0) return null;
  return (
    <section data-testid="home-backup" className="lt-callout lt-stack-tight" aria-labelledby="home-backup-title">
      <h2 id="home-backup-title">{t('Back up your wallet')}</h2>
      <p className="lt-hint">{t('Back up why')}</p>
      <div className="lt-actions">
        <ButtonLink tone="secondary" href="/wallet/embedded">
          {t('Back up')}
        </ButtonLink>
        <Button
          tone="quiet"
          onClick={() => {
            writeDismissed(person);
            setAway(true);
          }}
        >
          {t('Later')}
        </Button>
      </div>
    </section>
  );
}
