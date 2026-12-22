import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/account.css';
import { isHiddenPath } from '../../../app/feature-registry';
import { usePreferences, useResolvedTheme } from '../../../shared/preferences';
import { deskCopy } from './copy';
import { railFactsOf, useRailFacts, type AccountFacts, type RailFacts } from './facts';

export type DeskArea =
  'account' | 'verification' | 'display' | 'notifications' | 'security' | 'post-quantum' | 'api-keys' | 'trading-permissions';
type T = ReturnType<typeof deskCopy.useCopy>['t'];
type Area = { id: DeskArea | null; href: string; icon: IconName; name: string; value?: string | null };

const clean = (path: string) => path.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';

export function deskAreaOf(path: string): DeskArea | null {
  const at = clean(path);
  if (at === '/uc/account' || at === '/uc' || at === '/account') return 'account';
  if (at === '/verification') return 'verification';
  if (at === '/view') return 'display';
  if (at === '/notifications') return 'notifications';
  if (at === '/uc/trading-permissions') return 'trading-permissions';
  if (at === '/uc/safe/post-quantum') return 'post-quantum';
  if (at === '/uc/safe/api-keys' || at.startsWith('/uc/safe/api-keys/')) return 'api-keys';
  if (at === '/uc/safe') return 'security';
  return null;
}

export const FRAMES_ITSELF: ReadonlySet<DeskArea> = new Set(['account', 'verification', 'display']);

export function levelWord(level: RailFacts['level'], t: T): string | null {
  if (level.status === 'loading') return null;
  if (level.status === 'failed') return t('unread');
  if (!level.data) return null;
  if (level.data.tier === 'basic' && level.data.tradingOnly) return t('levelBasicTrading');
  return t(({ none: 'levelNone', basic: 'levelBasic', full: 'levelFull', institutional: 'levelInstitutional' } as const)[level.data.tier]);
}

function AreaLink({ area, here, away }: { area: Area; here: DeskArea; away: string | null }) {
  return (
    <li>
      <a
        href={area.href}
        aria-current={area.id !== null && area.id === here ? 'page' : undefined}
        aria-describedby={away ?? undefined}
        data-away={away === null ? undefined : true}
      >
        <Icon name={area.icon} small />
        <span className="acc-rail__name">{area.name}</span>
        {area.value ? <small className="acc-rail__value">{area.value}</small> : null}
        {away === null ? null : <Icon name="start" small />}
      </a>
    </li>
  );
}

function AccountRail({ here, facts }: { here: DeskArea; facts: RailFacts }) {
  const { t } = deskCopy.useCopy();
  const awayHint = useId();
  const { theme, displayCurrency } = usePreferences();
  const drawn = useResolvedTheme(theme);
  const { keys, passkeys } = facts;
  const groups: Array<{ id: string; name: string; away: boolean; areas: Area[] }> = [
    {
      id: 'you',
      name: t('groupYou'),
      away: false,
      areas: [
        { id: 'account', href: '/uc/account', icon: 'account', name: t('overview') },
        { id: 'verification', href: '/verification', icon: 'check', name: t('verification'), value: levelWord(facts.level, t) },
        {
          id: 'display',
          href: '/view',
          icon: 'sliders',
          name: t('display'),
          value: t('look', { theme: t(drawn === 'light' ? 'light' : 'dark'), currency: displayCurrency }),
        },
        { id: 'notifications', href: '/notifications', icon: 'bell', name: t('notifications') },
      ],
    },
    {
      id: 'safety',
      name: t('groupSafety'),
      away: false,
      areas: [
        {
          id: 'security',
          href: '/uc/safe',
          icon: 'shield',
          name: t('security'),
          value: passkeys === null ? null : t(passkeys > 0 ? 'passkeyOn' : 'passkeyOff'),
        },
        { id: 'post-quantum', href: '/uc/safe/post-quantum', icon: 'lock', name: t('postQuantum') },
        {
          id: 'api-keys',
          href: '/uc/safe/api-keys',
          icon: 'key',
          name: t('apiKeys'),
          value: keys === null ? null : keys === 0 ? t('keysNone') : t('keysCount', { count: keys }),
        },
        { id: 'trading-permissions', href: '/uc/trading-permissions', icon: 'trade', name: t('tradingPermissions') },
      ],
    },
    {
      id: 'tools',
      name: t('groupTools'),
      away: true,
      areas: [
        { id: null, href: '/agents', icon: 'agent', name: t('agents') },
        { id: null, href: '/fees', icon: 'fees', name: t('fees') },
        { id: null, href: '/developers', icon: 'code', name: t('developers') },
      ],
    },
    {
      id: 'help',
      name: t('groupHelp'),
      away: true,
      areas: [
        { id: null, href: '/support/tickets', icon: 'help', name: t('helpRequests') },
        { id: null, href: '/status', icon: 'pulse', name: t('status') },
      ],
    },
  ];
  return (
    <nav className="acc-rail" data-testid="acct-nav" aria-label={t('areas')}>
      <div className="acc-rail__in">
        {groups.map((group) => {
          const shown = group.areas.filter((area) => !isHiddenPath(area.href));
          return shown.length === 0 ? null : (
            <div key={group.id} className="acc-rail__group" data-away={group.away || undefined}>
              <p className="acc-rail__head" aria-hidden="true">
                {group.name}
              </p>
              <ul aria-label={group.name}>
                {shown.map((area) => (
                  <AreaLink key={area.href} area={area} here={here} away={group.away ? awayHint : null} />
                ))}
              </ul>
            </div>
          );
        })}
        <p id={awayHint} hidden>
          {t('awayHint')}
        </p>
      </div>
    </nav>
  );
}

function ReadingRail({ here }: { here: DeskArea }) {
  return <AccountRail here={here} facts={useRailFacts()} />;
}

export function AccountDesk({ here, facts, children }: { here: DeskArea; facts?: AccountFacts; children: ReactNode }) {
  return (
    <div className="acc-desk" data-here={here}>
      {facts ? <AccountRail here={here} facts={railFactsOf(facts)} /> : <ReadingRail here={here} />}
      <div className="acc-room">{children}</div>
    </div>
  );
}
