import { useState } from 'react';
import { Key, OnlyOn } from '@intafaced/ui/app';
import { held, useResource } from '../../../shared/resource';
import { useEmbeddedWalletAddress } from '../../protocol';
import { navigate } from '../../../app/location';
import { useSession } from '../../session';
import { venueApi } from '../../trade';
import { commandCopy } from './command-copy';
import { StepCard } from './StepCard';
import { readDismissed, writeDismissed } from './started';

const EPOCH = new Date(0).toISOString();

export function useBackupReminder(): { state: 'reading' | 'due' | 'none'; wallet: boolean; seen: () => void } {
  const { api, userId } = useSession();
  const wallet = useEmbeddedWalletAddress();
  const person = userId && wallet ? `backup:${userId}` : null;
  const [away, setAway] = useState<string | null>(null);
  const { resource } = useResource(
    (signal) => (person && wallet ? venueApi(api).fills(wallet, EPOCH, signal) : held<never>()),
    `home-backup:${person ?? ''}:${wallet ?? ''}`,
  );
  const gone = person === null || away === person || readDismissed(person);
  return {
    state:
      gone || resource.status === 'failed'
        ? 'none'
        : resource.status === 'loading'
          ? 'reading'
          : resource.data.value.length > 0
            ? 'due'
            : 'none',
    wallet: wallet !== null,
    seen: () => {
      writeDismissed(person);
      setAway(person);
    },
  };
}

export function BackupCard({ backup }: { backup: ReturnType<typeof useBackupReminder> }) {
  const { t } = commandCopy.useCopy();
  return (
    <StepCard
      testId="home-backup"
      icon="shield"
      title={t('Back up your wallet')}
      sub={
        <>
          {t('Back up line')}{' '}
          <OnlyOn on="desktop">
            <span>{t('Back up time')}</span>
          </OnlyOn>
        </>
      }
      end={
        <Key
          variant="grey"
          href="/wallet/embedded"
          onPress={() => {
            backup.seen();
            navigate('/wallet/embedded');
          }}
        >
          {t('Back up')}
        </Key>
      }
    />
  );
}
