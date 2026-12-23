import { EndRow, FixedOn, Key, Panel, PanelLink, PLine, Rows, SwitchRow, type IconName } from '@intafaced/ui/app';
import { centreCopy } from './centre-copy';
import { canToggleMute, channelState, OUT_OF_APP, type OutOfApp } from './prefs';
import type { ChannelView } from './channels';
import { useCentre } from './use-centre';

const TITLE = { email: 'channelEmail', push: 'channelPush', sms: 'channelSms' } as const;
const ICON: Record<OutOfApp, IconName> = { email: 'mail', push: 'phone', sms: 'sms' };
const PREFERENCES = '/notifications?view=settings';

export function SettingsWays({ title }: { title: string }) {
  const copy = centreCopy.useCopy();
  const { load, mute } = useCentre();
  return (
    <Panel
      surface="ledger"
      title={title}
      id="settings-ways"
      action={
        <PanelLink href={PREFERENCES} plain>
          {copy.t('byCategory')}
        </PanelLink>
      }
    >
      <Rows>
        <EndRow icon="bell" name={copy.t('channelInbox')} sub={copy.t('inboxState')} end={<FixedOn words={copy.t('fixedOn')} />} />
        {load.status === 'ready'
          ? OUT_OF_APP.map((channel) => (
              <Way key={channel} channel={channel} view={load.channels[channel]} onMute={(muted) => void mute(channel, muted)} />
            ))
          : OUT_OF_APP.map((channel) => (
              <EndRow
                key={channel}
                icon={ICON[channel]}
                name={copy.t(TITLE[channel])}
                sub={load.status === 'failed' ? copy.t('waysFailed') : copy.t('waysReading')}
              />
            ))}
      </Rows>
      <PLine>{copy.t('waysUrgentNote')}</PLine>
    </Panel>
  );
}

function Way({ channel, view, onMute }: { channel: OutOfApp; view: ChannelView; onMute: (muted: boolean) => void }) {
  const copy = centreCopy.useCopy();
  const name = copy.t(TITLE[channel]);
  const state = channelState(channel, view.facts);
  const sub =
    state === 'on' || state === 'muted'
      ? channel === 'push'
        ? copy.t(state === 'on' ? 'pushStateAllowed' : 'stateMuted')
        : (view.address ?? '')
      : copy.t(
          state === 'platformOff'
            ? 'waysPlatformOff'
            : state === 'unverified'
              ? 'stateUnverified'
              : channel === 'push'
                ? 'waysNoPhone'
                : channel === 'sms'
                  ? 'stateNoNumber'
                  : 'stateNoTarget',
        );
  if ((state === 'on' || state === 'muted') && canToggleMute(view.facts))
    return (
      <SwitchRow
        icon={ICON[channel]}
        name={name}
        sub={sub}
        label={copy.t('switchLabel', { channel: name })}
        checked={state === 'on'}
        onChange={(on) => onMute(!on)}
      />
    );
  const end =
    state === 'noTarget' ? (
      <Key variant="quiet" href={PREFERENCES}>
        {copy.t(channel === 'push' ? 'waysAllow' : channel === 'sms' ? 'addNumber' : 'addAddress')}
      </Key>
    ) : state === 'unverified' ? (
      <Key variant="quiet" href={PREFERENCES}>
        {copy.t('confirmCode')}
      </Key>
    ) : undefined;
  return <EndRow icon={ICON[channel]} name={name} sub={sub} end={end} />;
}
