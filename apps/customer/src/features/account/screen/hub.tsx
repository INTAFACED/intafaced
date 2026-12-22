import { useState, type ReactNode } from 'react';
import { Fail, Icon, Key, Panel, Row, Rows, StatusWord, Tag, Tags, type IconName, OnlyOn } from '@intafaced/ui/app';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';
import { IDENTITY_LIST_SESSIONS } from '@intafaced/contracts/identity-list-sessions-procedures';
import { IDENTITY_WEBAUTHN_LIST } from '@intafaced/contracts/identity-webauthn-procedures';
import { callAs, type ApiResult } from '../../../shared/api';
import { useResource, type Resource } from '../../../shared/resource';
import { useFailureWords } from '../../../shared/failure-words';
import { usePreferences, useResolvedTheme } from '../../../shared/preferences';
import { uiLocales } from '../../../shared/locale';
import { isHiddenPath } from '../../../app/feature-registry';
import { navigate } from '../../../app/location';
import { useSession } from '../../session';
import { passkeysIn } from '../security-guards';
import { verificationStatus } from '../verification-guards';
import { readApiKeyRecords } from '../api-key-records-api';
import { byFamily } from '../devices-api';
import { accountScreenCopy } from './copy';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type T = ReturnType<typeof accountScreenCopy.useCopy>['t'];

const PASSKEY_WINDOW = 20;
const SESSION_WINDOW = 100;

type Link = { href: string; icon: IconName; name: string; value?: ReactNode };

function LinkRows({ links, label }: { links: readonly Link[]; label?: string }) {
  const shown = links.filter((link) => !isHiddenPath(link.href.split('#')[0]!));
  return (
    <Rows label={label}>
      {shown.map((link) => (
        <li key={link.href + link.name}>
          <Row size="one" lead={<Icon name={link.icon} small />} name={link.name} href={link.href} trailing={link.value} chevron />
        </li>
      ))}
    </Rows>
  );
}

const valueOf = (words: ReactNode) => <span className="app-row__end app-label app-t2">{words}</span>;

export function PanelFail({ name, failure, retry }: { name: string; failure: Failed; retry: () => void }) {
  const { t } = accountScreenCopy.useCopy();
  const words = useFailureWords(failure, true);
  return (
    <Fail
      name={name}
      sub={words.body}
      action={
        words.retry ? (
          <Key variant="quiet" onClick={retry}>
            {t('Try again')}
          </Key>
        ) : undefined
      }
    />
  );
}

const failureOf = (...reads: Resource<unknown>[]) => reads.find((read) => read.status === 'failed')?.failure as Failed | undefined;

export function useVerificationLevel() {
  const { api, userId } = useSession();
  return useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_KYC_STATUS, { limit: 1 }, verificationStatus(userId, 1), { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `account-hub-level:${userId}`,
  );
}

type Level = ReturnType<typeof useVerificationLevel>['resource'];

function levelWords(level: Level, t: T): string | null {
  if (level.status !== 'ready' || !level.data) return null;
  const { tier, tradingOnly } = level.data;
  if (tier === 'basic' && tradingOnly) return t('Level basic trading');
  return t(({ none: 'Level none', basic: 'Level basic', full: 'Level full', institutional: 'Level institutional' } as const)[tier]);
}

export function ProfilePanel({
  handle,
  level,
  retry,
  children,
}: {
  handle: string | null;
  level: Level;
  retry: () => void;
  children: ReactNode;
}) {
  const { t } = accountScreenCopy.useCopy();
  const words = levelWords(level, t);
  const name = handle ? `@${handle}` : t('Your account');
  return (
    <Panel label={t('Your profile')}>
      <Row
        size="card"
        lead={
          <span className="app-avatar" aria-hidden="true">
            {handle ? handle.slice(0, 2).toUpperCase() : <Icon name="account" small />}
          </span>
        }
        name={<span lang={handle ? 'und' : undefined}>{name}</span>}
        sub={
          words ? (
            <Tags>
              <Tag>{words}</Tag>
            </Tags>
          ) : undefined
        }
      />
      {level.status === 'failed' && <PanelFail name={t('Profile unread')} failure={level.failure} retry={retry} />}
      {children}
    </Panel>
  );
}

export function SecurityPanel() {
  const { t } = accountScreenCopy.useCopy();
  const { api, userId } = useSession();
  const passkeys = useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_WEBAUTHN_LIST, { limit: PASSKEY_WINDOW }, passkeysIn(PASSKEY_WINDOW), { signal })
        : Promise.resolve({ ok: true as const, data: [] }),
    `account-hub-passkeys:${userId}`,
  );
  const sessions = useResource(
    (signal) =>
      userId
        ? api.call(IDENTITY_LIST_SESSIONS, { userId, limit: SESSION_WINDOW }, { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `account-hub-sessions:${userId}`,
  );
  const failed = failureOf(passkeys.resource, sessions.resource);
  const keyCount = passkeys.resource.status === 'ready' ? passkeys.resource.data.length : null;
  const seats = sessions.resource.status === 'ready' && sessions.resource.data ? sessions.resource.data : null;
  const devices = seats ? byFamily(seats.sessions).length : null;
  const links: Link[] = [
    {
      href: '/uc/safe#security-passkeys',
      icon: 'key',
      name: t('Passkey'),
      value:
        keyCount === null
          ? undefined
          : valueOf(<StatusWord tone={keyCount > 0 ? 'done' : 'waiting'}>{t(keyCount > 0 ? 'On' : 'Not set up')}</StatusWord>),
    },
    { href: '/uc/safe#security-authenticator', icon: 'shield', name: t('Two-factor') },
    {
      href: '/uc/safe#security-sessions',
      icon: 'phone',
      name: t('Devices'),
      value:
        devices === null || devices === 0
          ? undefined
          : valueOf(
              seats?.nextCursor
                ? t('Signed in more', { count: devices })
                : devices === 1
                  ? t('Signed in one')
                  : t('Signed in many', { count: devices }),
            ),
    },
    { href: '/verification', icon: 'check', name: t('Verification') },
    { href: '/uc/safe/post-quantum', icon: 'lock', name: t('Post-quantum account') },
    {
      href: '/uc/safe',
      icon: 'lock',
      name: t('Freeze everything'),
      value: (
        <OnlyOn on="desktop">
          <span className="app-row__end app-label app-t2">{t('Freeze words')}</span>
        </OnlyOn>
      ),
    },
  ];
  return (
    <Panel title={t('Security')} label={t('Security')}>
      <LinkRows links={links} label={t('Security')} />
      {failed && (
        <PanelFail
          name={t('Security unread')}
          failure={failed}
          retry={() => {
            if (passkeys.resource.status === 'failed') passkeys.reload();
            if (sessions.resource.status === 'failed') sessions.reload();
          }}
        />
      )}
    </Panel>
  );
}

export function ToolsPanel() {
  const { t } = accountScreenCopy.useCopy();
  const { api, userId } = useSession();
  const keys = useResource(
    (signal) => (userId ? readApiKeyRecords(api, 50, signal) : Promise.resolve({ ok: true as const, data: [] })),
    `account-hub-keys:${userId}`,
  );
  const live = keys.resource.status === 'ready' ? keys.resource.data.filter((key) => !key.revoked).length : null;
  const links: Link[] = [
    {
      href: '/uc/safe/api-keys',
      icon: 'key',
      name: t('API keys'),
      value:
        live === null ? undefined : valueOf(live === 0 ? t('Keys none') : live === 1 ? t('Keys one') : t('Keys many', { count: live })),
    },
    { href: '/agents', icon: 'agent', name: t('Agents') },
    { href: '/fees', icon: 'fees', name: t('Fees'), value: valueOf(t('Fee table')) },
    { href: '/uc/trading-permissions', icon: 'trade', name: t('Trading permissions') },
  ];
  return (
    <nav data-testid="acct-nav" aria-label={t('Trading tools')}>
      <Panel title={t('Trading tools')} label={t('Trading tools')}>
        <LinkRows links={links} />
        {keys.resource.status === 'failed' && <PanelFail name={t('Keys unread')} failure={keys.resource.failure} retry={keys.reload} />}
      </Panel>
    </nav>
  );
}

function useLookWords(t: T) {
  const { theme, language } = usePreferences();
  const drawn = useResolvedTheme(theme);
  const name = uiLocales.find((entry) => entry.code === language)?.nativeName ?? language;
  return t('Look value', { theme: t(drawn === 'light' ? 'Light' : 'Dark'), language: name });
}

export function SettingsPanel() {
  const { t } = accountScreenCopy.useCopy();
  const look = useLookWords(t);
  return (
    <Panel title={t('Settings')} label={t('Settings')}>
      <LinkRows
        links={[
          { href: '/view', icon: 'sliders', name: t('Look and language'), value: valueOf(look) },
          { href: '/notifications', icon: 'bell', name: t('Notifications'), value: valueOf(t('Notifications words')) },
        ]}
      />
    </Panel>
  );
}

const helpLinks = (t: T): Link[] => [
  { href: '/support/tickets', icon: 'help', name: t('Help and requests') },
  { href: '/status', icon: 'pulse', name: t('Status') },
  { href: '/developers', icon: 'code', name: t('Developers'), value: valueOf(t('API guide')) },
];

export function HelpPanel() {
  const { t } = accountScreenCopy.useCopy();
  return (
    <Panel title={t('Help')} label={t('Help')}>
      <LinkRows links={helpLinks(t)} />
    </Panel>
  );
}

export function AppPanel() {
  const { t } = accountScreenCopy.useCopy();
  const look = useLookWords(t);
  return (
    <Panel title={t('App')} label={t('App')}>
      <LinkRows
        links={[
          { href: '/view', icon: 'sliders', name: t('Settings'), value: valueOf(look) },
          { ...helpLinks(t)[0]!, name: t('Help') },
          ...helpLinks(t)
            .slice(1)
            .map((link) => ({ ...link, value: undefined })),
        ]}
      />
    </Panel>
  );
}

export function SignOut() {
  const { t } = accountScreenCopy.useCopy();
  const { logout, retryLogout } = useSession();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const after = (result: { ok: boolean }) => (result.ok ? navigate('/', true) : setUnconfirmed(true));
  return (
    <>
      {unconfirmed && (
        <Fail
          name={t('Sign out unconfirmed')}
          action={
            <Key variant="quiet" onClick={() => void retryLogout().then(after)}>
              {t('Try again')}
            </Key>
          }
        />
      )}
      <Key variant="line" onClick={() => void logout().then(after)}>
        <Icon name="out" small />
        {t('Sign out')}
      </Key>
    </>
  );
}
