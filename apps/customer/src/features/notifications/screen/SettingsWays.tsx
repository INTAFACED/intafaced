import type { ReactNode } from 'react';
import { Icon, Key, Panel, PanelLink, PLine, Rows, type IconName } from '@intafaced/ui/app';
import { centreCopy } from './centre-copy';
import { canToggleMute, channelState, OUT_OF_APP, type OutOfApp } from './prefs';
import { useCentre, type ChannelView } from './use-centre';

const TITLE = { email: 'channelEmail', push: 'channelPush', sms: 'channelSms' } as const;
const ICON: Record<OutOfApp, IconName> = { email: 'mail', push: 'phone', sms: 'mobile' };
const PREFERENCES = '/notifications?view=settings';

/** Settings' Notifications panel (/view, as drawn): the four ways we reach you, each read from svc-notify and paused or resumed in place; the category table stays on Notifications' Preferences, one tap away. */
export function SettingsWays({ title }: { title: string }) {
  const copy = centreCopy.useCopy();
  const { load, mute } = useCentre();
  return (
    <Panel title={title} id="settings-ways" action={<PanelLink href={PREFERENCES}>{copy.t('byCategory')}</PanelLink>}>
      <Rows>
        <WayRow icon="bell" name={copy.t('channelInbox')} sub={copy.t('inboxState')} end={<FixedOn words={copy.t('fixedOn')} />} />
        {load.status === 'ready'
          ? OUT_OF_APP.map((channel) => (
              <Way key={channel} channel={channel} view={load.channels[channel]} onMute={(muted) => void mute(channel, muted)} />
            ))
          : OUT_OF_APP.map((channel) => (
              <WayRow
                key={channel}
                icon={ICON[channel]}
                name={copy.t(TITLE[channel])}
                sub={load.status === 'failed' ? copy.t('waysFailed') : copy.t('waysReading')}
              />
            ))}
      </Rows>
      <PLine>{copy.t('urgentNote')}</PLine>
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
            ? 'statePlatformOff'
            : state === 'unverified'
              ? 'stateUnverified'
              : channel === 'push'
                ? 'waysNoPhone'
                : 'stateNoTarget',
        );
  const end =
    (state === 'on' || state === 'muted') && canToggleMute(view.facts) ? (
      <WaySwitch label={copy.t('switchLabel', { channel: name })} on={state === 'on'} onChange={(on) => onMute(!on)} />
    ) : state === 'noTarget' ? (
      <Key variant="quiet" href={PREFERENCES}>
        {copy.t(channel === 'push' ? 'waysAllow' : 'addAddress')}
      </Key>
    ) : state === 'unverified' ? (
      <Key variant="quiet" href={PREFERENCES}>
        {copy.t('confirmCode')}
      </Key>
    ) : undefined;
  return <WayRow icon={ICON[channel]} name={name} sub={sub} end={end} />;
}

function WaySwitch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <span className="app-switchbox">
      <input
        type="checkbox"
        className="app-choice__in"
        aria-label={label}
        checked={on}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="app-switch" aria-hidden="true" />
    </span>
  );
}

function FixedOn({ words }: { words: string }) {
  return (
    <span className="app-fixedon">
      <Icon name="lock" small />
      {words}
    </span>
  );
}

function WayRow({ icon, name, sub, end }: { icon: IconName; name: string; sub: string; end?: ReactNode }) {
  return (
    <li>
      <div className="app-row app-row--plain">
        <span className="app-row__lead">
          <Icon name={icon} small />
        </span>
        <span className="app-row__main">
          <span className="app-row__name">{name}</span>
          <span className="app-row__sub">{sub}</span>
        </span>
        {end}
      </div>
    </li>
  );
}
