import { useState } from 'react';
import { Icon, Key } from '@intafaced/ui/app';
import { useResource } from '../../../shared/resource';
import { useEmbeddedWalletAddress } from '../../protocol';
import { useSession } from '../../session';
import { venueApi } from '../../trade';
import { commandCopy } from './command-copy';
import { readDismissed, writeDismissed } from './started';

const EPOCH = new Date(0).toISOString();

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
    <section data-testid="home-backup" className="app-panel" aria-labelledby="home-backup-title">
      <div className="app-row app-row--card app-row--plain">
        <span className="app-row__lead">
          <Icon name="lock" small />
        </span>
        <span className="app-row__main">
          <span className="app-row__name" role="heading" aria-level={2} id="home-backup-title">
            {t('Back up your wallet')}
          </span>
          <span className="app-row__sub">{t('Back up why')}</span>
        </span>
        <Key variant="grey" href="/wallet/embedded">
          {t('Back up')}
        </Key>
        <Key
          variant="quiet"
          onClick={() => {
            writeDismissed(person);
            setAway(true);
          }}
        >
          {t('Later')}
        </Key>
      </div>
    </section>
  );
}
