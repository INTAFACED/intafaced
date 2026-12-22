import type { ReactNode } from 'react';
import { Icon, type IconName } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/account.css';
import { isHiddenPath } from '../../../app/feature-registry';
import { usePreferences, useResolvedTheme } from '../../../shared/preferences';
import { deskCopy } from './copy';
import type { AccountFacts } from './facts';

export type DeskArea = 'account' | 'verification' | 'display';
type T = ReturnType<typeof deskCopy.useCopy>['t'];
type Area = { href: string; icon: IconName; name: string; value?: string | null; here?: boolean };

export function levelWord(level: AccountFacts['level']['resource'], t: T): string | null {
  if (level.status === 'loading') return null;
  if (level.status === 'failed') return t('unread');
  if (!level.data) return null;
  if (level.data.tier === 'basic' && level.data.tradingOnly) return t('levelBasicTrading');
  return t(({ none: 'levelNone', basic: 'levelBasic', full: 'levelFull', institutional: 'levelInstitutional' } as const)[level.data.tier]);
}

function AreaLink({ area }: { area: Area }) {
  return (
    <li>
      <a href={area.href} aria-current={area.here ? 'page' : undefined}>
        <Icon name={area.icon} small />
        <span className="acc-rail__name">{area.name}</span>
        {area.value ? <small className="acc-rail__value">{area.value}</small> : null}
      </a>
    </li>
  );
}

function AccountRail({ here, facts }: { here: DeskArea; facts: AccountFacts }) {
  const { t } = deskCopy.useCopy();
  const { theme, displayCurrency } = usePreferences();
  const drawn = useResolvedTheme(theme);
  const keys = facts.keys.live;
  const passkeys = facts.passkeys.count;
  const groups: Array<{ id: string; name: string; areas: Area[] }> = [
    {
      id: 'you',
      name: t('groupYou'),
      areas: [
        { href: '/uc/account', icon: 'account', name: t('overview'), here: here === 'account' },
        {
          href: '/verification',
          icon: 'check',
          name: t('verification'),
          value: levelWord(facts.level.resource, t),
          here: here === 'verification',
        },
        {
          href: '/view',
          icon: 'sliders',
          name: t('display'),
          value: t('look', { theme: t(drawn === 'light' ? 'light' : 'dark'), currency: displayCurrency }),
          here: here === 'display',
        },
        { href: '/notifications', icon: 'bell', name: t('notifications') },
      ],
    },
    {
      id: 'safety',
      name: t('groupSafety'),
      areas: [
        {
          href: '/uc/safe',
          icon: 'shield',
          name: t('security'),
          value: passkeys === null ? null : t(passkeys > 0 ? 'passkeyOn' : 'passkeyOff'),
        },
        { href: '/uc/safe/post-quantum', icon: 'lock', name: t('postQuantum') },
        {
          href: '/uc/safe/api-keys',
          icon: 'key',
          name: t('apiKeys'),
          value: keys === null ? null : keys === 0 ? t('keysNone') : t('keysCount', { count: keys }),
        },
        { href: '/uc/trading-permissions', icon: 'trade', name: t('tradingPermissions') },
      ],
    },
    {
      id: 'tools',
      name: t('groupTools'),
      areas: [
        { href: '/agents', icon: 'agent', name: t('agents') },
        { href: '/fees', icon: 'fees', name: t('fees') },
        { href: '/developers', icon: 'code', name: t('developers') },
      ],
    },
    {
      id: 'help',
      name: t('groupHelp'),
      areas: [
        { href: '/support/tickets', icon: 'help', name: t('helpRequests') },
        { href: '/status', icon: 'pulse', name: t('status') },
      ],
    },
  ];
  return (
    <nav className="acc-rail" data-testid="acct-nav" aria-label={t('areas')}>
      <div className="acc-rail__in">
        {groups.map((group) => {
          const shown = group.areas.filter((area) => !isHiddenPath(area.href));
          return shown.length === 0 ? null : (
            <div key={group.id} className="acc-rail__group">
              <p className="acc-rail__head" aria-hidden="true">
                {group.name}
              </p>
              <ul aria-label={group.name}>
                {shown.map((area) => (
                  <AreaLink key={area.href} area={area} />
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </nav>
  );
}

export function AccountDesk({ here, facts, children }: { here: DeskArea; facts: AccountFacts; children: ReactNode }) {
  return (
    <div className="acc-desk" data-here={here}>
      <AccountRail here={here} facts={facts} />
      <div className="acc-room">{children}</div>
    </div>
  );
}
