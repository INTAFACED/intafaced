import { Button, Switch } from '@intafaced/ui/lit';
import { centreCopy } from './centre-copy';
import { ChannelCard } from './ChannelCard';
import { CategoryGrid } from './CategoryGrid';
import { OUT_OF_APP } from './prefs';
import { TelegramCard } from './TelegramCard';
import { LoadFailed, Loading } from './parts';
import { useCentre } from './use-centre';

type Centre = ReturnType<typeof useCentre>;

export function WaysCards({
  channels,
  mute,
  reload,
}: {
  channels: Extract<Centre['load'], { status: 'ready' }>['channels'];
  mute: Centre['mute'];
  reload: Centre['reload'];
}) {
  const copy = centreCopy.useCopy();
  return (
    <ul data-testid="nf-card" className="lt-rows">
      <li data-testid="nf-channelcard">
        <div className="lt-actions">
          <span className="lt-lines">
            <span data-testid="nf-title">{copy.t('channelInbox')}</span>
            <span data-testid="nf-body">{copy.t('inboxState')}</span>
          </span>
          <span />
          <Switch label={copy.t('channelInbox')} checked disabled onChange={() => undefined} />
        </div>
      </li>
      {OUT_OF_APP.map((channel) => (
        <ChannelCard key={channel} channel={channel} view={channels[channel]} onMute={mute} onChanged={reload} />
      ))}
    </ul>
  );
}

export default function NotificationSettings() {
  const copy = centreCopy.useCopy();
  const { load, reload, mute } = useCentre();
  return (
    <>
      <p className="lt-hint">{copy.t('prefsIntro')}</p>
      {load.status === 'loading' ? (
        <Loading label={copy.t('waysTitle')} rows={3} />
      ) : load.status === 'failed' ? (
        <LoadFailed title={copy.t('loadFailed')} onRetry={reload} retryLabel={copy.t('tryAgain')} />
      ) : (
        <>
          <h2>{copy.t('waysTitle')}</h2>
          <WaysCards channels={load.channels} mute={mute} reload={reload} />
          <p className="lt-hint">{copy.t('urgentNote')}</p>
          <TelegramCard />
          <CategoryGrid />
          <section aria-labelledby="nf-quiet">
            <h2 id="nf-quiet">{copy.t('quietTitle')}</h2>
            <div className="lt-actions">
              <span className="lt-lines">
                <span data-testid="nf-title">{copy.t('quietLabel')}</span>
                <span data-testid="nf-body" id="nf-quiet-why">
                  {copy.t('quietReason')}
                </span>
              </span>
              <Button tone="secondary" disabled aria-describedby="nf-quiet-why">
                {copy.t('quietValue')}
              </Button>
            </div>
          </section>
        </>
      )}
    </>
  );
}
