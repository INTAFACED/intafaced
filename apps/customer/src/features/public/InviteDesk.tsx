import type { ReactNode } from 'react';
import { Pane, Stats, Workspace } from '@intafaced/ui/app';
import { IDENTITY_AFFILIATES_ATTACH_WINDOW } from '@intafaced/contracts/identity-affiliates-procedures';
import { usePreferences } from '../../shared/preferences';
import { useResource } from '../../shared/resource';
import { NO_FIGURE } from '../../shared/money';
import { useSession } from '../session';
import { LinkList, shownLinks } from './desk-parts';

const OWN_LINK = { href: '/uc/promotion', name: '' };
import { inviteTimeText } from './invite-time';
import { publicDeskCopy } from './public-desk-copy';

export type InviteLink = 'none' | 'checking' | 'valid' | 'invalid' | 'refused';

function WindowFact() {
  const { api } = useSession();
  const d = publicDeskCopy.useCopy();
  const { timeZone } = usePreferences();
  const { resource } = useResource(
    (signal) => api.call(IDENTITY_AFFILIATES_ATTACH_WINDOW, undefined, { signal }),
    'referral-attach-window',
  );
  if (resource.status === 'loading') return <>{d.t('loading')}</>;
  if (resource.status === 'failed')
    return (
      <span>
        {NO_FIGURE}
        <span className="app-sr"> {d.t('invWindowUnread')}</span>
      </span>
    );
  const data = resource.data;
  const at = data.closesAt ? inviteTimeText(data.closesAt, d.renderedLocale, timeZone) : null;
  if (data.state === 'unset' || at === null) return <>{d.t('invWindowUnset')}</>;
  return <>{d.t(data.state === 'open' ? 'invWindowOpen' : 'invWindowClosed', { at })}</>;
}

export function InviteDesk({
  title,
  description,
  link,
  signedIn,
  meta,
  rail,
  children,
}: {
  title: string;
  description: string;
  link: InviteLink;
  signedIn: boolean;
  meta: ReactNode;
  rail: ReactNode;
  children: ReactNode;
}) {
  const { t } = publicDeskCopy.useCopy();
  const linkWord = {
    none: t('invLinkNone'),
    checking: t('invLinkChecking'),
    valid: t('invLinkValid'),
    invalid: t('invLinkInvalid'),
    refused: t('invLinkRefused'),
  }[link];
  return (
    <div className="lf-room lf-invite">
      <Workspace
        label={title}
        sideLabel={t('invRail')}
        side={
          <>
            <Pane title={t('invRail')}>{meta}</Pane>
            {rail ? <div className="lf-rail">{rail}</div> : null}
            {signedIn && shownLinks([OWN_LINK]).length > 0 ? (
              <Pane title={t('invAccount')}>
                <LinkList links={[{ ...OWN_LINK, name: t('invAccount'), sub: t('invAccountSub') }]} />
              </Pane>
            ) : null}
          </>
        }
      >
        <Pane level={1} title={title} sub={description}>
          <Stats
            label={title}
            items={[
              { key: 'link', label: t('invLink'), value: linkWord },
              { key: 'you', label: t('invYou'), value: signedIn ? t('invSignedIn') : t('invSignedOut') },
              { key: 'window', label: t('invWindow'), value: signedIn ? <WindowFact /> : t('invWindowGuest') },
              { key: 'referrer', label: t('invReferrer'), value: signedIn ? t('invReferrerAsk') : t('invWindowGuest') },
            ]}
          />
        </Pane>
        <div className="lf-invite__body">{children}</div>
      </Workspace>
    </div>
  );
}
