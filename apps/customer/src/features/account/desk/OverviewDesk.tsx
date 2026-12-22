import { useId, type ReactNode } from 'react';
import { Icon, Key, Pairs, Pane, PaneRow, PaneStack, Stats, StatusWord, Workspace, type IconName, type Stat } from '@intafaced/ui/app';
import type { KycLadderLevel } from '@intafaced/contracts/identity-kyc-levels';
import { IDENTITY_KYC_LEVELS_DESCRIBE } from '@intafaced/contracts/identity-kyc-procedures';
import { IDENTITY_PROFILE_GET } from '@intafaced/contracts/identity-profile-procedures';
import { PAY_WITHDRAWAL_TIER_LIMITS } from '@intafaced/contracts/pay-withdrawal-procedures';
import { isHiddenPath } from '../../../app/feature-registry';
import { dates } from '../../../data';
import { num } from '../../../data/figures';
import { usePreferences, useResolvedTheme } from '../../../shared/preferences';
import { uiLocales } from '../../../shared/locale';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { AccountStatusPanel, useAccountStatus, type LevelGate } from '../AccountStatus';
import { accountScreenCopy } from '../screen/copy';
import { PanelFail, type useVerificationLevel } from '../screen/hub';
import { verificationCopy } from '../verification-copy';
import { verificationLadderCopy } from '../verification-ladder-copy';
import { AccountDesk, levelWord } from './AccountDesk';
import { deskCopy } from './copy';
import { useAccountFacts, type AccountFacts } from './facts';
import { asCleared, newly, rank, type Ladder } from './ladder';

type T = ReturnType<typeof deskCopy.useCopy>['t'];
type Status = ReturnType<typeof useAccountStatus>;

const LEVEL_GATED = [
  ['trade', 'trade'],
  ['withdraw_to_address', 'withdraw'],
] as const;

function levelGates(ladder: Ladder | null, words: ReturnType<typeof verificationLadderCopy.useCopy>['t']): LevelGate[] {
  const rung = ladder?.levels.find((each) => each.level === ladder.held);
  if (!ladder || !rung) return [];
  return LEVEL_GATED.flatMap(([action, feature]) => {
    const now = rung.features.find((each) => each.feature === feature);
    if (!now || now.state === 'allowed') return [];
    const needs =
      now.state === 'needs_level'
        ? now.level
        : ladder.levels.find(
            (each) => rank(each.level) > rank(ladder.held) && each.features.some((f) => f.feature === feature && f.state === 'allowed'),
          )?.level;
    return needs ? [{ action, needs: words(needs) }] : [];
  });
}

function stateWord(status: Status['resource'], gates: readonly LevelGate[], t: T): { value: string; sub: string } {
  if (status.status === 'loading') return { value: t('reading'), sub: '' };
  if (status.status === 'failed' || !status.data) return { value: t('unread'), sub: '' };
  const held = status.data.cannot.length;
  const sub =
    held > 0 ? t('heldActions', { count: held }) : gates.length > 0 ? t('gatedActions', { count: gates.length }) : t('everyAction');
  const value =
    status.data.state === 'active'
      ? t('stateActive')
      : status.data.state === 'restricted'
        ? t('stateLimited')
        : status.data.state === 'frozen_self'
          ? t('stateFrozen')
          : status.data.state === 'closed'
            ? t('stateClosed')
            : t('stateLimited');
  return { value, sub };
}

function NextStep({ facts, status, ladder }: { facts: AccountFacts; status: Status['resource']; ladder: Ladder | null }) {
  const { t } = deskCopy.useCopy();
  const words = verificationLadderCopy.useCopy().t;
  const level = facts.level.resource;
  const step = (title: string, body: string, href: string, go: string, icon: IconName) => ({ title, body, href, go, icon });
  const chosen = (() => {
    if (status.status === 'ready' && status.data && status.data.state !== 'active')
      return step(t('stepHeld'), t('stepHeldBody'), '#account-status', t('stepHeldGo'), 'alert');
    if (level.status === 'ready' && level.data?.tier === 'none') {
      const features = ladder ? newly(ladder, 'basic', words) : '';
      return step(
        t('stepVerify'),
        features ? t('stepVerifyBody', { level: words('basic'), features }) : t('stepVerifyPlain'),
        '/verification#guided',
        t('stepVerifyGo'),
        'check',
      );
    }
    if (facts.passkeys.count === 0)
      return step(t('stepPasskey'), t('stepPasskeyBody'), '/uc/safe#security-passkeys', t('stepPasskeyGo'), 'key');
    if (ladder) {
      const next = ladder.levels.find((rung) => rank(rung.level) > rank(ladder.held));
      if (next) {
        const name = words(next.level);
        const review = next.reviewHours === null ? words('noReviewTime') : words('reviewTime', { hours: String(next.reviewHours) });
        const adds = newly(ladder, next.level, words);
        const body = !next.requirements.published
          ? adds
            ? t('stepLevelOpenAdds', { level: name, features: adds, review })
            : t('stepLevelOpen', { level: name, review })
          : adds
            ? t('stepLevelAdds', { level: name, features: adds, needs: next.requirements.keys.map((key) => words(key)).join(', '), review })
            : t('stepLevelBody', { level: name, needs: next.requirements.keys.map((key) => words(key)).join(', '), review });
        return step(t('stepLevel', { level: name }), body, '/verification#request', t('stepLevelGo', { level: name }), 'check');
      }
      return step(t('stepNone'), t('stepNoneBody'), '/uc/safe#security-sessions', t('stepNoneGo'), 'phone');
    }
    return null;
  })();
  return (
    <Pane title={t('nextStep')} tone="mark" testId="account-next-step">
      {chosen ? (
        <div className="acc-next">
          <span className="acc-next__icon" aria-hidden="true">
            <Icon name={chosen.icon} small />
          </span>
          <div className="acc-next__words">
            <strong>{chosen.title}</strong>
            <p>{chosen.body}</p>
          </div>
          <Key variant="lime" href={chosen.href}>
            {chosen.go}
          </Key>
        </div>
      ) : (
        <p className="acc-quiet">{level.status === 'failed' || status.status === 'failed' ? t('stepUnread') : t('stepReading')}</p>
      )}
    </Pane>
  );
}

function LinkList({ links, label }: { links: Array<{ href: string; icon: IconName; name: string; value?: ReactNode }>; label: string }) {
  return (
    <ul className="acc-links" aria-label={label}>
      {links
        .filter((link) => !isHiddenPath(link.href.split('#')[0]!))
        .map((link) => (
          <li key={link.href + link.name}>
            <a href={link.href}>
              <Icon name={link.icon} small />
              <span className="acc-links__name">{link.name}</span>
              {link.value !== undefined ? <span className="acc-links__value">{link.value}</span> : null}
              <Icon name="chev" small />
            </a>
          </li>
        ))}
    </ul>
  );
}

function SecurityPane({ facts }: { facts: AccountFacts }) {
  const s = accountScreenCopy.useCopy().t;
  const { t } = deskCopy.useCopy();
  const keys = facts.passkeys.count;
  const devices = facts.sessions.devices;
  const failed =
    facts.passkeys.resource.status === 'failed'
      ? facts.passkeys.resource.failure
      : facts.sessions.resource.status === 'failed'
        ? facts.sessions.resource.failure
        : null;
  return (
    <Pane title={s('Security')} flush>
      <LinkList
        label={s('Security')}
        links={[
          {
            href: '/uc/safe#security-passkeys',
            icon: 'key',
            name: s('Passkey'),
            value:
              keys === null ? undefined : <StatusWord tone={keys > 0 ? 'done' : 'waiting'}>{s(keys > 0 ? 'On' : 'Not set up')}</StatusWord>,
          },
          { href: '/uc/safe#security-authenticator', icon: 'shield', name: s('Two-factor') },
          {
            href: '/uc/safe#security-sessions',
            icon: 'phone',
            name: s('Devices'),
            value:
              devices === null || devices.count === 0
                ? undefined
                : devices.more
                  ? s('Signed in more', { count: devices.count })
                  : devices.count === 1
                    ? s('Signed in one')
                    : s('Signed in many', { count: devices.count }),
          },
          { href: '/uc/safe', icon: 'lock', name: t('freezeRow'), value: t('freezeWords') },
        ]}
      />
      {failed && (
        <div className="acc-fail">
          <PanelFail
            name={s('Security unread')}
            failure={failed}
            retry={() => {
              if (facts.passkeys.resource.status === 'failed') facts.passkeys.reload();
              if (facts.sessions.resource.status === 'failed') facts.sessions.reload();
            }}
          />
        </div>
      )}
    </Pane>
  );
}

function PreferencesPane() {
  const { t } = deskCopy.useCopy();
  const preferences = usePreferences();
  const drawn = useResolvedTheme(preferences.theme);
  const language = uiLocales.find((entry) => entry.code === preferences.language)?.nativeName ?? preferences.language;
  return (
    <Pane
      title={t('preferences')}
      tools={
        <a className="acc-tool" href="/view">
          {t('prefChange')}
        </a>
      }
    >
      <Pairs
        label={t('preferences')}
        items={[
          { key: 'theme', label: t('prefTheme'), value: t(drawn === 'light' ? 'light' : 'dark') },
          { key: 'language', label: t('prefLanguage'), value: <span lang={preferences.language}>{language}</span> },
          { key: 'currency', label: t('prefCurrency'), value: preferences.displayCurrency },
          { key: 'zone', label: t('prefZone'), value: preferences.timeZone === 'device' ? t('prefZoneDevice') : preferences.timeZone },
          { key: 'balances', label: t('prefBalances'), value: t(preferences.hideBalances ? 'prefBalancesHidden' : 'prefBalancesShown') },
          { key: 'up', label: t('prefUp'), value: t(preferences.upColor === 'red' ? 'prefUpRed' : 'prefUpGreen') },
        ]}
      />
    </Pane>
  );
}

function LimitsPane({ held, unread }: { held: KycLadderLevel | null; unread: boolean }) {
  const { t } = deskCopy.useCopy();
  const words = verificationLadderCopy.useCopy().t;
  const { api, userId } = useSession();
  const { resource, reload } = useResource(
    (signal) => api.call(PAY_WITHDRAWAL_TIER_LIMITS, {}, { signal }),
    `account-desk-limits:${userId}`,
  );
  const rows = resource.status === 'ready' && held ? resource.data.limits.filter((limit) => limit.tier === held) : [];
  return (
    <Pane title={t('limitsTitle')} sub={held ? t('limitsLevel', { level: words(held) }) : undefined} flush testId="account-limits">
      {unread ? (
        <p className="acc-quiet acc-pad">{t('limitsLevelUnread')}</p>
      ) : resource.status === 'loading' || held === null ? (
        <p className="acc-quiet acc-pad">{t('reading')}</p>
      ) : resource.status === 'failed' ? (
        <div className="acc-pad acc-row-note">
          <span>{t('limitsNotRead')}</span>
          <Key variant="quiet" onPress={reload}>
            {t('limitsRetry')}
          </Key>
        </div>
      ) : held === 'none' ? (
        <p className="acc-quiet acc-pad">{t('limitsNoLevel')}</p>
      ) : rows.length === 0 ? (
        <p className="acc-quiet acc-pad">{t('limitsNone', { level: words(held) })}</p>
      ) : (
        <table className="acc-table">
          <thead>
            <tr>
              <th scope="col">{t('colAsset')}</th>
              <th scope="col">{t('colPerTx')}</th>
              <th scope="col">{t('colDay')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.assetId}>
                <th scope="row" lang="zxx">
                  {row.assetId}
                </th>
                <td className="app-num">{num.coin(row.perTx)}</td>
                <td className="app-num">{num.coin(row.rolling24h)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {resource.status === 'ready' && held !== null && held !== 'none' ? (
        <p className="acc-quiet acc-pad acc-foot-note">
          {words(rows.length === 0 ? 'limitUnsetRefused' : resource.data.enforced ? 'limitOthersRefused' : 'limitsNotApplied')}
        </p>
      ) : null}
    </Pane>
  );
}

export function OverviewDesk({
  level: levelRead,
  handle,
  ids,
  subaccounts,
  subaccountCount,
  subaccountFailed,
  subaccountLimit,
  banner,
  rankPerks,
  membership,
  eligibility,
}: {
  level: ReturnType<typeof useVerificationLevel>;
  handle: string | null;
  ids: ReactNode;
  subaccounts: ReactNode;
  subaccountCount: number | null;
  subaccountFailed: boolean;
  subaccountLimit: number;
  banner: ReactNode;
  rankPerks: ReactNode;
  membership: ReactNode;
  eligibility: ReactNode;
}) {
  const facts = useAccountFacts(levelRead);
  const { t } = deskCopy.useCopy();
  const record = verificationCopy.useCopy();
  const ladderWords = verificationLadderCopy.useCopy().t;
  const { api, userId } = useSession();
  const { timeZone } = usePreferences();
  const heading = useId();
  const status = useAccountStatus();
  const profile = useResource((signal) => api.call(IDENTITY_PROFILE_GET, undefined, { signal }), `account-desk-profile:${userId}`);
  const describe = useResource((signal) => api.call(IDENTITY_KYC_LEVELS_DESCRIBE, {}, { signal }), `account-desk-ladder:${userId}`);
  const level = facts.level.resource;
  const tradingOnly = level.status === 'ready' ? level.data?.tradingOnly : undefined;
  const ladder = describe.resource.status === 'ready' ? asCleared(describe.resource.data, tradingOnly) : null;
  const held = level.status === 'ready' && level.data ? level.data.tier : null;
  const latest = level.status === 'ready' && level.data ? level.data.records[0] : undefined;
  const name = profile.resource.status === 'ready' ? profile.resource.data.displayName : null;
  const region = profile.resource.status === 'ready' ? profile.resource.data.region : null;
  const gates = levelGates(ladder, ladderWords);
  const state = stateWord(status.resource, gates, t);
  const count = (value: number | null, read: { status: string }) =>
    value === null ? (read.status === 'failed' ? t('unread') : t('reading')) : String(value);
  const devices = facts.sessions.devices;
  const stats: Stat[] = [
    {
      key: 'level',
      label: t('statLevel'),
      value: levelWord(level, t) ?? t('reading'),
      sub:
        latest?.status === 'approved' && latest.reviewedAt
          ? t('approvedOn', { date: dates.stamp(latest.reviewedAt, timeZone) })
          : latest
            ? record.t(latest.status)
            : level.status === 'ready'
              ? t('noRequest')
              : undefined,
    },
    { key: 'state', label: t('statState'), value: state.value, sub: state.sub || undefined },
    {
      key: 'passkeys',
      label: t('statPasskeys'),
      value: count(facts.passkeys.count, facts.passkeys.resource),
      sub: facts.passkeys.count === 0 ? t('passkeysNone') : undefined,
    },
    {
      key: 'devices',
      label: t('statDevices'),
      value:
        devices === null
          ? count(null, facts.sessions.resource)
          : devices.more
            ? t('devicesMore', { count: devices.count })
            : t('devicesMany', { count: devices.count }),
      sub: facts.sessions.signIns === null ? undefined : t('devicesSessions', { count: facts.sessions.signIns }),
    },
    {
      key: 'keys',
      label: t('statKeys'),
      value: count(facts.keys.live, facts.keys.resource),
      sub: facts.keys.made === null ? undefined : t('keysOf', { count: facts.keys.made }),
    },
    ...(subaccountCount === null && subaccounts === null
      ? []
      : [
          {
            key: 'subaccounts',
            label: t('statSubaccounts'),
            value: subaccountCount !== null ? String(subaccountCount) : subaccountFailed ? t('unread') : t('reading'),
            sub: t('subaccountsShown', { limit: subaccountLimit }),
          },
        ]),
  ];
  const initials = handle ? handle.slice(0, 2).toUpperCase() : null;
  return (
    <AccountDesk here="account" facts={facts}>
      <Workspace
        scroll
        label={t('yourAccount')}
        side={
          <PaneStack>
            <NextStep facts={facts} status={status.resource} ladder={ladder} />
            <LimitsPane held={held} unread={level.status === 'failed'} />
            <SecurityPane facts={facts} />
            <div className="acc-old">{rankPerks}</div>
            <PreferencesPane />
          </PaneStack>
        }
        sideLabel={t('side')}
      >
        {banner}
        <section className="acc-head" aria-labelledby={heading}>
          <div className="acc-head__who">
            <span className="acc-disc" aria-hidden="true">
              {initials ?? <Icon name="account" small />}
            </span>
            <div className="acc-head__names">
              <h1 className="app-title" id={heading}>
                {t('accountTitle')}
              </h1>
              <p>
                {name ? <strong lang="und">{name}</strong> : null}
                {handle ? <span lang="und">@{handle}</span> : null}
                {region ? <span lang="zxx">{region}</span> : null}
              </p>
            </div>
          </div>
          <Stats items={stats} label={t('facts')} />
          <div className="acc-ids" aria-label={t('ids')} role="group">
            {ids}
          </div>
        </section>
        <div className="acc-old" id="account-status-pane">
          <AccountStatusPanel resource={status.resource} reload={status.reload} gates={gates} />
        </div>
        {subaccounts}
        <PaneRow cols="minmax(0, 1.4fr) minmax(0, 1fr)">
          <div className="acc-old">{eligibility}</div>
          <div className="acc-old">{membership}</div>
        </PaneRow>
      </Workspace>
    </AccountDesk>
  );
}
