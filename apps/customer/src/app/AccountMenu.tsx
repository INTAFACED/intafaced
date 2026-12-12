import { useId } from 'react';
import { Button, Segmented } from '@intafaced/ui/lit';
import { IDENTITY_ME } from '@intafaced/contracts/identity-handles';
import { handleNamed } from '../data/identity';
import { useAccountViewStatus } from '../features/account/ViewSync';
import { verificationStatus } from '../features/account/verification-guards';
import { useSession } from '../features/session/session';
import { PERSONAL_PROFILE } from '../features/session/profiles';
import { LanguageMenu } from '../shared/LanguageMenu';
import { savePreferences, useResolvedTheme, usePreferences } from '../shared/preferences';
import { useResource } from '../shared/resource';
import { accountMenuCopy } from './account-menu-copy';
import { isHiddenPath } from './feature-registry';
import { navigate } from './location';
import { shellCopy } from './shell-copy';
import { proCopy } from '../features/home/screen/pro-copy';
import { IDENTITY_PROFILE_GET } from '@intafaced/contracts/identity-profile-procedures';
import { callAs } from '../shared/api';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';

function Summary() {
  const { api, userId, profiles } = useSession();
  const { t } = accountMenuCopy.useCopy();
  const copy = accountMenuCopy.useCopy();
  const me = useResource((signal) => api.call(IDENTITY_ME, undefined, { signal, accept: handleNamed }), `menu-me:${userId}`);
  const profile = useResource((signal) => api.call(IDENTITY_PROFILE_GET, undefined, { signal }), `menu-profile:${userId}`);
  const level = useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_KYC_STATUS, { limit: 1 }, verificationStatus(userId, 1), { signal })
        : Promise.resolve({ ok: false as const, reason: 'unauthorized' as const, message: '' }),
    `menu-kyc:${userId}`,
  );
  const loading = me.resource.status === 'loading' || profile.resource.status === 'loading' || level.resource.status === 'loading';
  const handle = me.resource.status === 'ready' ? me.resource.data.handle : null;
  const name = profile.resource.status === 'ready' ? profile.resource.data.displayName : null;
  const levelKey =
    level.resource.status === 'ready'
      ? level.resource.data.tier === 'basic' && level.resource.data.tradingOnly
        ? ('levelBasicTrading' as const)
        : ({ none: 'levelNone', basic: 'levelBasic', full: 'levelFull', institutional: 'levelInstitutional' } as const)[
            level.resource.data.tier
          ]
      : null;
  return (
    <li className="tb-account-summary" aria-label={t('summaryLabel')} aria-busy={loading} data-testid="account-summary">
      {loading ? (
        <span className="tb-account-summary__skeleton" aria-hidden="true" />
      ) : (
        <>
          <strong>{name ?? (handle ? `@${handle}` : t('summaryUnread'))}</strong>
          <small>{handle ? `@${handle}` : t('summaryUnread')}</small>
        </>
      )}
      {userId ? <small lang="zxx">{copy.t('summaryAccountId', { id: `${userId.slice(0, 8)}…` })}</small> : null}
      {!loading ? <small>{copy.t('summaryVerification', { level: levelKey ? t(levelKey) : t('summaryUnread') })}</small> : null}
      {profiles.business ? (
        <small aria-label={t('chipLabel')} data-testid="profile-chip">
          {copy.t('chip', { name: profiles.business.name })}
        </small>
      ) : null}
    </li>
  );
}

function Profiles({ close }: { close: () => void }) {
  const { profiles } = useSession();
  const { t } = accountMenuCopy.useCopy();
  const copy = accountMenuCopy.useCopy();
  const choose = (id: string) => {
    savePreferences({ activeProfile: id });
    close();
    if (id !== PERSONAL_PROFILE) navigate('/pay/merchant');
  };
  return (
    <>
      <li role="presentation" className="tb-account-heading">
        {t('profilesTitle')}
      </li>
      <li>
        <Button
          tone="bare"
          className="tb-account-item"
          aria-pressed={profiles.active === PERSONAL_PROFILE}
          data-testid="profile-personal"
          onClick={() => choose(PERSONAL_PROFILE)}
        >
          {t('personal')}
        </Button>
      </li>
      {profiles.businesses.map((row) => (
        <li key={row.id}>
          <Button
            tone="bare"
            className="tb-account-item"
            aria-pressed={profiles.active === row.id}
            data-testid="profile-business"
            onClick={() => choose(row.id)}
          >
            {copy.t('businessNamed', { name: row.name })}
          </Button>
        </li>
      ))}
      {profiles.status === 'unread' ? (
        <li className="tb-account-note" role="status">
          {t('businessUnread')}{' '}
          <Button tone="bare" className="tb-account-link" onClick={profiles.reload}>
            {t('businessRetry')}
          </Button>
        </li>
      ) : null}
      {profiles.notice === 'gone' ? (
        <li className="tb-account-note" role="status" data-testid="profile-gone">
          {t('businessGone')}
        </li>
      ) : null}
      {profiles.status === 'ready' && profiles.businesses.length === 0 && !isHiddenPath('/pay/onboarding') ? (
        <li>
          <a className="tb-account-item" href="/pay/onboarding" onClick={close} data-testid="open-business">
            {t('openBusiness')}
          </a>
        </li>
      ) : null}
      <li>
        <a className="tb-account-item" href="/uc/account#subaccount-list-heading" onClick={close}>
          {t('subAccounts')}
        </a>
      </li>
    </>
  );
}

/** Simple or Pro, kept here at every width while Home still has both layouts, so Pro can always be left. */
function ModeRow() {
  const { t: tp } = proCopy.useCopy();
  const { t } = shellCopy.useCopy();
  const { layoutMode } = usePreferences();
  return (
    <li className="tb-account-mode">
      <span className="tb-account-mode__label">{tp('Switch name')}</span>
      <Segmented
        label={tp('Switch name')}
        value={layoutMode}
        onChange={(value) => savePreferences({ layoutMode: value })}
        options={[
          { value: 'simple', label: t('Simple') },
          { value: 'pro', label: t('Pro') },
        ]}
      />
    </li>
  );
}

export function AccountMenuBody({ close, onSignOut }: { close: () => void; onSignOut: () => void }) {
  const { t } = accountMenuCopy.useCopy();
  const { theme } = usePreferences();
  const status = useAccountViewStatus();
  const id = useId();
  const row = (href: string, label: string, value?: string) =>
    isHiddenPath(href) ? null : (
      <li>
        <a className="tb-account-item" href={href} onClick={close}>
          {label}
          {value ? <span className="tb-account-value">{value}</span> : null}
        </a>
      </li>
    );
  const drawn = useResolvedTheme(theme);
  return (
    <ul aria-labelledby={id}>
      <span id={id} hidden>
        {t('menu')}
      </span>
      <Summary />
      <li className="tb-account-divider" role="separator" />
      <Profiles close={close} />
      <li className="tb-account-divider" role="separator" />
      <ModeRow />
      <li className="tb-account-language">
        <LanguageMenu keptIn={status === 'not-saved' ? 'not-saved' : 'account'} onSelect={(next) => savePreferences({ language: next })} />
      </li>
      {row('/view', t('theme'), t(drawn === 'light' ? 'themeLight' : 'themeDark'))}
      <li className="tb-account-divider" role="separator" />
      {row('/uc/account', t('account'))}
      {row('/uc/safe', t('security'))}
      {row('/verification', t('verification'))}
      {row('/developers', t('developer'))}
      <li className="tb-account-divider" role="separator" />
      <li>
        <Button
          tone="bare"
          className="tb-account-item"
          onClick={() => {
            close();
            onSignOut();
          }}
        >
          {t('signOut')}
        </Button>
      </li>
    </ul>
  );
}
