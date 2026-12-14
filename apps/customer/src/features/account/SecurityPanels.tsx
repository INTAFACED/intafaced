import { useRef, useState, type ReactNode } from 'react';
import {
  Banner,
  Col,
  Icon,
  Key,
  Mark,
  Note,
  Panel,
  PanelLink,
  PFoot,
  PLine,
  QuickActions,
  Row,
  Rows,
  StatusWord,
  StudioHero,
  Tag,
  type IconName,
} from '@intafaced/ui/app';
import { IDENTITY_ACCOUNT_COMPROMISED_MINE } from '@intafaced/contracts/identity-account-procedures';
import { IDENTITY_AUTH_SELF_FREEZE_STATUS } from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_FACTOR_STATUS } from '@intafaced/contracts/identity-factor-status-procedures';
import { IDENTITY_LIST_PASSKEYS } from '@intafaced/contracts/identity-list-passkeys-procedures';
import { IDENTITY_LIST_SESSIONS } from '@intafaced/contracts/identity-list-sessions-procedures';
import { IDENTITY_PROFILE_ANTI_PHISHING_GET } from '@intafaced/contracts/identity-profile-procedures';
import { IDENTITY_RECOVERY_KEYS_LIST } from '@intafaced/contracts/identity-recovery-procedures';
import { IDENTITY_REVOKE_SESSION_FAMILY } from '@intafaced/contracts/identity-revoke-session-family-procedures';
import { IDENTITY_SECURITY_LOCK_READ } from '@intafaced/contracts/identity-security-lock-procedures';
import { IDENTITY_SECURITY_LOG, SECURITY_LOG_MAX } from '@intafaced/contracts/identity-security-log-procedures';
import { IDENTITY_SESSION_SETTINGS } from '@intafaced/contracts/identity-session-settings-procedures';
import { IDENTITY_SIGNIN_METHODS } from '@intafaced/contracts/identity-signin-methods-procedures';
import { IDENTITY_TOTP_MANAGE_STATUS } from '@intafaced/contracts/identity-totp-manage-procedures';
import { IDENTITY_TRUSTED_DEVICES_LIST } from '@intafaced/contracts/identity-trusted-devices-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { TRADE_STAFF_ACCESS_MINE } from '@intafaced/contracts/trade-staff-access-procedures';
import { dates, num } from '../../data';
import { betaDropsLink } from '../../app/beta-links';
import { navigate } from '../../app/location';
import type { ApiResult } from '../../shared/api';
import { useMounted } from '../../shared/outside';
import { usePreferences } from '../../shared/preferences';
import { held, useResource } from '../../shared/resource';
import './security-gauge.css';
import { createPostQuantumApi, createPqMoneyApi, shortAddress } from '../protocol';
import { useSession } from '../session';
import { byFamily, countryName, deviceName } from './devices-api';
import { idleSince } from './identity-session-guards';
import { lockStage } from './security-lock';
import { securityPanelsCopy as copy } from './security-panels-copy';
import { Failure, Loading, PageBanner } from './security-parts';
import type { MethodStart } from './SigninMethods';

export type SecuritySheet =
  | { name: 'methods'; start?: MethodStart }
  | { name: 'passkeys'; secondStep?: boolean }
  | { name: 'phishing'; start?: 'set' | 'remove' }
  | { name: 'devices'; remove?: { id: string; label: string } }
  | { name: 'lock'; start?: 'lock' | 'unlock' }
  | { name: 'freeze'; lift?: boolean }
  | {
      name: 'authenticator' | 'codes' | 'password' | 'recoveryKeys' | 'idle' | 'checklist' | 'events' | 'channels';
    };

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Read<T> = { data: T | null; failure: Failed | null; reload: () => void };
type T = ReturnType<typeof copy.useCopy>['t'];
type Log = ProcedureOutput<typeof IDENTITY_SECURITY_LOG>;

const CODES_MADE = 10;
const LOG_ROWS = 5;
const GAUGE_RADIUS = 20;
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS;
const PHONE = /Android|iPhone|iPad|Mobile/;
const named = (label: string) => deviceName({ userAgent: label, device: label }) ?? label;
const lead = (name: IconName) => <Icon name={name} small />;

function ProtectionGauge({
  done,
  total,
  alert,
  ready,
  label,
}: {
  done: number;
  total: number;
  alert: boolean;
  ready: boolean;
  label: string;
}) {
  const ratio = ready && total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  const dashOffset = GAUGE_CIRCUMFERENCE * (1 - ratio);
  const arcClass = alert
    ? 'safe-gauge__arc safe-gauge__arc--danger'
    : ratio > 0
      ? 'safe-gauge__arc safe-gauge-gain'
      : 'safe-gauge__arc safe-gauge__arc--muted';
  const score = ready ? `${done}/${total}` : '...';
  return (
    <div className="safe-gauge" data-testid="security-protection-gauge" data-score={ready ? String(done) : ''}>
      <span className="safe-gauge__ring">
        <svg viewBox="0 0 48 48" width="48" height="48" role="img" aria-label={`${label}: ${score}`}>
          <circle className="safe-gauge__track" cx="24" cy="24" r={GAUGE_RADIUS} strokeWidth="4" />
          <circle
            className={arcClass}
            cx="24"
            cy="24"
            r={GAUGE_RADIUS}
            strokeWidth="4"
            strokeDasharray={GAUGE_CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
          />
        </svg>
      </span>
      <span className="safe-gauge__copy">
        <span className="safe-gauge__score">{score}</span>
        <span className="safe-gauge__label">{label}</span>
      </span>
    </div>
  );
}

function useRead<T>(name: string, revision: number, read: (signal: AbortSignal) => Promise<ApiResult<T>>): Read<T> {
  const { userId } = useSession();
  const { resource, reload } = useResource((signal) => (userId ? read(signal) : held<T>()), `security:${name}:${userId}:${revision}`);
  const last = useRef<{ userId: string | null; data: T } | null>(null);
  if (resource.status === 'ready') last.current = { userId, data: resource.data };
  const kept = last.current?.userId === userId ? last.current.data : null;
  return {
    data: resource.status === 'failed' ? null : resource.status === 'ready' ? resource.data : kept,
    failure: resource.status === 'failed' ? resource.failure : null,
    reload,
  };
}

function Body<T>({ read, rows, children }: { read: Read<T>; rows?: number; children: (data: T) => ReactNode }) {
  if (read.failure) return <Failure result={read.failure} retry={read.reload} />;
  return read.data === null ? <Loading rows={rows} /> : children(read.data);
}

const Act = ({ children, onPress, label, disabled }: { children: ReactNode; onPress: () => void; label?: string; disabled?: boolean }) => (
  <Key variant="quiet" aria-label={label} disabled={disabled} onClick={onPress}>
    {children}
  </Key>
);

export function SecurityPanels({
  revision,
  checkedAt,
  refresh,
  blocked,
  openSheet,
  onSetup,
  onAddPasskey,
  onSignOutEverywhere,
  children,
}: {
  revision: number;
  checkedAt: number;
  refresh: () => void;
  blocked: (kind: 'options' | 'setup' | 'logout') => boolean;
  openSheet: (sheet: SecuritySheet) => void;
  onSetup: () => void;
  onAddPasskey: () => void;
  onSignOutEverywhere: () => void;
  children?: ReactNode;
}) {
  const { t } = copy.useCopy();
  const { api, userId } = useSession();
  const { timeZone } = usePreferences();
  const day = (iso: string) => dates.stamp(iso, timeZone).split(',')[0] ?? '';
  const at = (iso: string) => dates.stamp(iso, timeZone);

  const factors = useRead('factors', revision, (signal) => api.call(IDENTITY_FACTOR_STATUS, undefined, { signal }));
  const methods = useRead('methods', revision, (signal) => api.call(IDENTITY_SIGNIN_METHODS, {}, { signal }));
  const passkeys = useRead('passkeys', revision, (signal) => api.call(IDENTITY_LIST_PASSKEYS, { limit: 200 }, { signal }));
  const totp = useRead('totp', revision, (signal) => api.call(IDENTITY_TOTP_MANAGE_STATUS, undefined, { signal }));
  const phishing = useRead('phishing', revision, (signal) => api.call(IDENTITY_PROFILE_ANTI_PHISHING_GET, undefined, { signal }));
  const log = useRead('log', revision, (signal) => api.call(IDENTITY_SECURITY_LOG, { limit: LOG_ROWS }, { signal }));
  const devices = useRead('devices', revision, (signal) =>
    userId ? api.call(IDENTITY_LIST_SESSIONS, { userId, limit: 100 }, { signal }) : held<never>(),
  );
  const trusted = useRead('trusted', revision, (signal) => api.call(IDENTITY_TRUSTED_DEVICES_LIST, undefined, { signal }));
  const recoveryKeys = useRead('recovery-keys', revision, (signal) => api.call(IDENTITY_RECOVERY_KEYS_LIST, {}, { signal }));
  const idle = useRead('idle', revision, (signal) => api.call(IDENTITY_SESSION_SETTINGS, {}, { signal }));
  const freeze = useRead('freeze', revision, (signal) => api.call(IDENTITY_AUTH_SELF_FREEZE_STATUS, undefined, { signal }));
  const lock = useRead('lock', revision, (signal) => api.call(IDENTITY_SECURITY_LOCK_READ, undefined, { signal }));
  const compromise = useRead('compromise', revision, (signal) => api.call(IDENTITY_ACCOUNT_COMPROMISED_MINE, undefined, { signal }));
  const staff = useRead('staff', revision, (signal) => api.call(TRADE_STAFF_ACCESS_MINE, { limit: 200 }, { signal }));
  const pq = useRead('pq', revision, (signal) => createPostQuantumApi(api).status(signal));

  const reads = [factors, methods, passkeys, totp, phishing, log, trusted, recoveryKeys, idle, freeze, lock, compromise, staff, pq];
  const frozenSince = freeze.data?.frozen ? freeze.data.since : null;
  const open = compromise.data?.case ?? null;
  const protectionReady = Boolean(factors.data && phishing.data);
  const protectionDone =
    factors.data && phishing.data
      ? [
          factors.data.passkeys.count > 0,
          factors.data.authenticator.on,
          factors.data.passkeys.count > 1,
          factors.data.recoveryCodesLeft > 0,
          Boolean(phishing.data.code),
        ].filter(Boolean).length
      : 0;

  return (
    <>
      <Col span={12}>
        <StudioHero
          art="security-shield"
          title={t('security')}
          status={open ? t('secured') : frozenSince ? t('frozen') : t('checked', { time: dates.clock(checkedAt, timeZone) })}
          statusTone={open || frozenSince ? 'waiting' : 'done'}
          meta={
            <ProtectionGauge
              done={protectionDone}
              total={5}
              alert={Boolean(open || frozenSince)}
              ready={protectionReady}
              label={t('protection')}
            />
          }
          actions={
            <QuickActions
              bare
              label={t('wrong')}
              actions={[
                {
                  id: 'freeze',
                  label: t('actFreeze'),
                  icon: 'freeze',
                  tone: 'danger',
                  onPress: () => openSheet({ name: 'freeze' }),
                },
                {
                  id: 'lock',
                  label: t('actLock'),
                  icon: 'lock',
                  tone: 'danger',
                  onPress: () => openSheet({ name: 'lock' }),
                },
                {
                  id: 'compromised',
                  label: t('actCompromised'),
                  icon: 'shield',
                  tone: 'danger',
                  onPress: () => navigate('/uc/safe/compromised'),
                },
              ]}
            />
          }
        />
      </Col>
      {open && (
        <Col span={12}>
          <Banner
            icon="shield"
            title={t('secured')}
            words={t(frozenSince ? 'securedFrozen' : 'securedWords', { time: at(open.openedAt) })}
            actions={<span className="app-label">{t('workThrough')}</span>}
          />
        </Col>
      )}
      {devices.failure && (
        <Col span={12}>
          <PageBanner
            role="alert"
            testId="security__devices-failed"
            icon="refresh"
            title={t('devicesFailed')}
            words={<p>{t(reads.some((read) => read.failure) ? 'devicesFailedAlone' : 'devicesFailedWords')}</p>}
            actions={
              <Key variant="grey" onClick={devices.reload}>
                {t('tryAgain')}
              </Key>
            }
          />
        </Col>
      )}
      {frozenSince && !open && (
        <Col span={12}>
          <Banner
            icon="freeze"
            title={t('youFroze')}
            words={t('youFrozeWords')}
            actions={
              <Key variant="grey" onClick={() => openSheet({ name: 'freeze', lift: true })}>
                {t('reactivate')}
              </Key>
            }
          />
        </Col>
      )}
      {children}
      <Col span={4} stack>
        <Panel title={t('wrong')}>
          {compromise.failure && <Failure result={compromise.failure} retry={compromise.reload} />}
          <Rows>
            <li>
              <Row
                lead={lead('freeze')}
                name={t('freeze')}
                sub={frozenSince ? t('frozenBy', { time: at(frozenSince) }) : t(freeze.failure ? 'unread' : 'freezeWhy')}
                trailing={frozenSince ? <StatusWord tone="waiting">{t('frozen')}</StatusWord> : undefined}
                chevron
                onPress={() => openSheet({ name: 'freeze' })}
              />
            </li>
            <li>
              <LockRow {...{ t, lock, at, openSheet }} />
            </li>
            <li>
              <Row lead={lead('shield')} name={t('compromised')} sub={t('compromisedWhy')} chevron href="/uc/safe/compromised" />
            </li>
            <li>
              <Row
                lead={lead('globe')}
                name={t('channels')}
                sub={t('channelsWhy')}
                chevron
                onPress={() => openSheet({ name: 'channels' })}
              />
            </li>
            <li>
              <Row
                lead={lead('people')}
                testId="staff-access-link"
                name={t('staff')}
                sub={
                  staff.data
                    ? staff.data.rows[0]
                      ? t('staffLooks', { count: staff.data.rows.length, time: at(staff.data.rows[0].occurredAt) })
                      : t('staffNone')
                    : t(staff.failure ? 'unread' : 'staffUnread')
                }
                chevron
                href="/uc/safe/staff-access"
              />
            </li>
          </Rows>
        </Panel>
        {open && <AfterCompromise open={open} t={t} at={at} />}
        <Checklist {...{ t, factors, phishing, blocked, onSetup, onAddPasskey }} openSheet={openSheet} />
        <Panel title={t('methods')}>
          <Methods {...{ t, methods, passkeys, totp, log, day, blocked, onSetup, onAddPasskey, openSheet }} />
        </Panel>
      </Col>
      <Col span={4} stack>
        <DevicesPanel {...{ t, devices, at, blocked, onSignOutEverywhere, openSheet, refresh }} />
        <Panel title={t('recovery')}>
          <Rows>
            <li>
              <Row
                lead={lead('doc')}
                name={t('codes')}
                sub={
                  totp.failure
                    ? t('unread')
                    : totp.data?.enabled
                      ? totp.data.recoveryCodesLeft > 0
                        ? t('codesLeft', { left: totp.data.recoveryCodesLeft, total: CODES_MADE })
                        : t('codesUsed')
                      : t('codesNone')
                }
                trailing={
                  totp.data?.enabled && totp.data.recoveryCodesLeft > 0 ? (
                    <StatusWord tone="done">{t('saved')}</StatusWord>
                  ) : totp.data ? (
                    <Tag>{t('toDo')}</Tag>
                  ) : undefined
                }
                onPress={() => openSheet({ name: 'authenticator' })}
              />
            </li>
            <li>
              <Row
                lead={lead('people')}
                subApart
                name={t('keys')}
                sub={
                  recoveryKeys.data?.ready && recoveryKeys.data.heir && recoveryKeys.data.threshold
                    ? t('keysHeld', {
                        heir: `@${recoveryKeys.data.heir.handle.replace(/^@/, '')}`,
                        count: recoveryKeys.data.activeKeys,
                        threshold: recoveryKeys.data.threshold,
                      })
                    : recoveryKeys.data && recoveryKeys.data.activeKeys > 0
                      ? t('keysMade', { count: recoveryKeys.data.activeKeys })
                      : t(recoveryKeys.failure ? 'unread' : 'keysNone')
                }
                trailing={
                  recoveryKeys.failure ? undefined : recoveryKeys.data?.ready ? (
                    <StatusWord tone="done">{t('set')}</StatusWord>
                  ) : (
                    <Act onPress={() => openSheet({ name: 'recoveryKeys' })}>{t('makeKey')}</Act>
                  )
                }
                onPress={() => openSheet({ name: 'recoveryKeys' })}
              />
            </li>
            <li>
              <Row lead={lead('help')} size="one" name={t('codesHelp')} chevron onPress={() => openSheet({ name: 'codes' })} />
            </li>
          </Rows>
        </Panel>
        <Phishing {...{ t, phishing, log, day, openSheet }} />
        <Panel title={t('idle')}>
          <Body read={idle} rows={1}>
            {({ appliedIdleSeconds, range }) => {
              const limits = { min: range.minSeconds / 60, max: range.maxSeconds / 60 };
              return (
                <Rows>
                  <li>
                    <Row
                      name={t('idleRow')}
                      sub={appliedIdleSeconds === null ? t('idleUnset', limits) : t('idleNow', { now: appliedIdleSeconds / 60, ...limits })}
                      onPress={() => openSheet({ name: 'idle' })}
                    />
                  </li>
                </Rows>
              );
            }}
          </Body>
        </Panel>
        {trusted.data && trusted.data.devices.length > 0 && (
          <Panel title={t('trusted')} action={<span className="app-label app-t2">{trusted.data.devices.length}</span>}>
            <Rows>
              {trusted.data.devices.map((device) => (
                <li key={device.id}>
                  <Row
                    lead={lead(PHONE.test(device.label) ? 'phone' : 'laptop')}
                    subApart
                    name={named(device.label)}
                    sub={t('trustedOn', { date: day(device.firstSeenAt) })}
                    trailing={
                      <Act
                        label={t('removeLabel', { device: named(device.label) })}
                        onPress={() => openSheet({ name: 'devices', remove: { id: device.id, label: named(device.label) } })}
                      >
                        {t('remove')}
                      </Act>
                    }
                    onPress={() => openSheet({ name: 'devices' })}
                  />
                </li>
              ))}
            </Rows>
          </Panel>
        )}
      </Col>
      <Col span={4} stack>
        <PostQuantum {...{ t, pq, revision }} />
        <Panel
          title={t('log')}
          action={
            <PanelLink plain onPress={() => openSheet({ name: 'events' })}>
              {t('allEvents')}
            </PanelLink>
          }
        >
          <Body read={log} rows={LOG_ROWS}>
            {(data) => <LogRows events={data.events} t={t} at={at} />}
          </Body>
        </Panel>
      </Col>
    </>
  );
}

function AfterCompromise({
  open,
  t,
  at,
}: {
  open: NonNullable<ProcedureOutput<typeof IDENTITY_ACCOUNT_COMPROMISED_MINE>['case']>;
  t: T;
  at: (iso: string) => string;
}) {
  const reported = open.notes[0]?.createdAt ?? null;
  const links = {
    password: '/uc/safe#password',
    second_factor: '/uc/safe#authenticator',
    devices: '/uc/safe#devices',
    api_keys: '/uc/safe/api-keys',
    addresses: '/uc/withdraw/address',
  } as const;
  const done = 1 + open.checklist.filter((entry) => entry.doneAt !== null).length + (reported ? 1 : 0);
  const state = (is: boolean) => (is ? <StatusWord tone="done">{t('done')}</StatusWord> : undefined);
  return (
    <Panel title={t('after')} action={<span className="app-label app-t2">{t('doneOf', { done, total: open.checklist.length + 2 })}</span>}>
      <Rows>
        <li>
          <Row lead={<Mark done />} name={t('endedAll')} sub={at(open.openedAt)} trailing={state(true)} />
        </li>
        {open.checklist.map(({ item, doneAt }) => (
          <li key={item}>
            <Row
              lead={<Mark done={doneAt !== null} />}
              name={t(`case_${item}`)}
              sub={doneAt ? at(doneAt) : t('toDo')}
              trailing={state(doneAt !== null)}
              chevron={!doneAt}
              href={doneAt || betaDropsLink(links[item]) ? undefined : links[item]}
            />
          </li>
        ))}
        <li>
          <Row
            lead={<Mark done={reported !== null} />}
            name={t('report')}
            sub={reported ? at(reported) : t('reportWhy')}
            trailing={
              reported ? (
                state(true)
              ) : (
                <Key variant="quiet" href="/uc/safe/compromised">
                  {t('file')}
                </Key>
              )
            }
          />
        </li>
      </Rows>
    </Panel>
  );
}

function Checklist({
  t,
  factors,
  phishing,
  blocked,
  onSetup,
  onAddPasskey,
  openSheet,
}: {
  t: T;
  factors: Read<ProcedureOutput<typeof IDENTITY_FACTOR_STATUS>>;
  phishing: Read<ProcedureOutput<typeof IDENTITY_PROFILE_ANTI_PHISHING_GET>>;
  blocked: (kind: 'options' | 'setup') => boolean;
  onSetup: () => void;
  onAddPasskey: () => void;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  const failed = factors.failure ? factors : phishing.failure ? phishing : null;
  if (failed?.failure || !factors.data || !phishing.data)
    return (
      <Panel title={t('checklist')}>
        {failed?.failure ? <Failure result={failed.failure} retry={failed.reload} /> : <Loading rows={5} />}
      </Panel>
    );
  const status = factors.data;
  const items = [
    ['passkey', status.passkeys.count > 0],
    ['authenticator', status.authenticator.on],
    ['backup', status.passkeys.count > 1],
    ['codes', status.recoveryCodesLeft > 0],
    ['phishing', Boolean(phishing.data.code)],
  ] as const;
  const done = items.filter(([, ok]) => ok).length;
  const next = items.find(([, ok]) => !ok)?.[0];
  return (
    <Panel title={t('checklist')} action={<span className="app-label app-t2">{t('doneOf', { done, total: items.length })}</span>}>
      <div className="app-safe__meter">
        <div className="app-progress__track" aria-hidden="true">
          <span style={{ inlineSize: `${(done * 100) / items.length}%` }} />
        </div>
      </div>
      <Rows>
        {items.map(([key, ok]) => (
          <li key={key}>
            <Row
              lead={<Mark done={ok} />}
              name={t(key)}
              sub={t(`${key}Why`)}
              trailing={ok ? <StatusWord tone="done">{t('done')}</StatusWord> : <Tag>{t('toDo')}</Tag>}
            />
          </li>
        ))}
      </Rows>
      <div className="app-subhead">{t('confirmBefore')}</div>
      <Rows>
        {status.secondStepRequired.floor.map((action) => (
          <li key={action}>
            <Row
              lead={lead(action === 'money_out' ? 'withdraw' : 'shield')}
              size="one"
              name={t(action)}
              trailing={<Tag>{t('required')}</Tag>}
              onPress={() => openSheet({ name: 'checklist' })}
            />
          </li>
        ))}
      </Rows>
      {next && (
        <PFoot>
          {next === 'authenticator' ? (
            <>
              <Key variant="lime" disabled={blocked('setup')} onClick={onSetup}>
                {t('startAuthenticator')}
              </Key>
              <span className="app-label">{t('aboutTwoMinutes')}</span>
            </>
          ) : next === 'codes' ? (
            <Key variant="lime" onClick={() => openSheet({ name: 'authenticator' })}>
              {t('makeCodes')}
            </Key>
          ) : next === 'phishing' ? (
            <Key variant="lime" onClick={() => openSheet({ name: 'phishing', start: 'set' })}>
              {t('setCode')}
            </Key>
          ) : (
            <Key variant="lime" disabled={blocked('options')} onClick={onAddPasskey}>
              {t('addPasskey')}
            </Key>
          )}
        </PFoot>
      )}
    </Panel>
  );
}

function Methods({
  t,
  methods,
  passkeys,
  totp,
  log,
  day,
  blocked,
  onSetup,
  onAddPasskey,
  openSheet,
}: {
  t: T;
  methods: Read<ProcedureOutput<typeof IDENTITY_SIGNIN_METHODS>>;
  passkeys: Read<ProcedureOutput<typeof IDENTITY_LIST_PASSKEYS>>;
  totp: Read<ProcedureOutput<typeof IDENTITY_TOTP_MANAGE_STATUS>>;
  log: Read<Log>;
  day: (iso: string) => string;
  blocked: (kind: 'options' | 'setup') => boolean;
  onSetup: () => void;
  onAddPasskey: () => void;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  const failed = [methods, passkeys, totp].find((read) => read.failure);
  if (failed?.failure)
    return <Failure result={failed.failure} retry={() => [methods, passkeys, totp].forEach((read) => read.failure && read.reload())} />;
  if (!methods.data || !passkeys.data || !totp.data) return <Loading rows={7} />;
  const ways = methods.data;
  const keys = passkeys.data.passkeys;
  const changedAt = log.data?.passwordChangedAt ?? null;
  const canStop = ways.password && totp.data.enabled && keys.length > 0;
  return (
    <Rows>
      <li>
        <Row
          lead={lead('finger')}
          subApart
          name={t('passkeys')}
          sub={keys.length === 0 ? t('noPasskeys') : keys.map((key) => key.label ?? t('unnamedPasskey')).join(', ')}
          trailing={
            <Act disabled={blocked('options')} onPress={onAddPasskey}>
              {t('addPasskey')}
            </Act>
          }
          onPress={() => openSheet({ name: 'passkeys' })}
        />
      </li>
      <li>
        <Row
          lead={lead('shield')}
          subApart
          name={t('authenticatorApp')}
          sub={totp.data.enabled ? (totp.data.enrolledAt ? t('onSince', { date: day(totp.data.enrolledAt) }) : t('on')) : t('notSetUp')}
          trailing={
            totp.data.enabled ? (
              <StatusWord tone="done">{t('on')}</StatusWord>
            ) : (
              <Act disabled={blocked('setup')} onPress={onSetup}>
                {t('setUp')}
              </Act>
            )
          }
          onPress={() => openSheet({ name: 'authenticator' })}
        />
      </li>
      <li>
        <Row
          lead={lead('lock')}
          subApart
          name={t('password')}
          sub={ways.password ? (changedAt ? t('changedOn', { date: day(changedAt) }) : t('passwordSet')) : t('passwordNotSet')}
          trailing={
            !ways.password ? undefined : canStop ? (
              <Act onPress={() => openSheet({ name: 'methods', start: 'stopPassword' })}>{t('stopPassword')}</Act>
            ) : (
              <Act onPress={() => openSheet({ name: 'password' })}>{t('changePassword')}</Act>
            )
          }
          onPress={() => openSheet(ways.password ? { name: 'password' } : { name: 'methods', start: 'password' })}
        />
      </li>
      <li>
        <Row
          lead={lead('phone')}
          subApart
          name={t('phone')}
          sub={ways.phone ?? t('noneLinked')}
          trailing={
            ways.phone ? (
              <StatusWord tone="done">{t('linked')}</StatusWord>
            ) : (
              <Act onPress={() => openSheet({ name: 'methods', start: 'phone' })}>{t('linkPhone')}</Act>
            )
          }
          onPress={() => openSheet({ name: 'methods' })}
        />
      </li>
      <li>
        <Row
          lead={lead('wallet')}
          subApart
          name={t('wallets')}
          sub={
            ways.wallets.length > 0
              ? t('walletCount', {
                  count: ways.wallets.length,
                  list: ways.wallets.map((wallet) => shortAddress(wallet.address)).join(', '),
                })
              : t('noneLinked')
          }
          trailing={<Act onPress={() => openSheet({ name: 'methods', start: 'wallet' })}>{t('linkWallet')}</Act>}
          onPress={() => openSheet({ name: 'methods' })}
        />
      </li>
      <li>
        <Row
          lead={lead('account')}
          subApart
          name={t('social')}
          sub={ways.providers.length > 0 ? ways.providers.join(', ') : t('noneLinked')}
          trailing={<Act onPress={() => openSheet({ name: 'methods', start: 'social' })}>{t('linkSocial')}</Act>}
          onPress={() => openSheet({ name: 'methods' })}
        />
      </li>
      <li>
        <Row
          lead={lead('finger')}
          subApart
          name={t('passkeyAfter')}
          sub={passkeys.data.secondStep ? t('everySignIn') : undefined}
          trailing={
            passkeys.data.secondStep ? (
              <StatusWord tone="done">{t('on')}</StatusWord>
            ) : (
              <Act onPress={() => openSheet({ name: 'passkeys', secondStep: keys.length > 0 })}>{t('askPasskey')}</Act>
            )
          }
          onPress={() => openSheet({ name: 'passkeys' })}
        />
      </li>
    </Rows>
  );
}

function DevicesPanel({
  t,
  devices,
  at,
  blocked,
  onSignOutEverywhere,
  openSheet,
  refresh,
}: {
  t: T;
  devices: Read<ProcedureOutput<typeof IDENTITY_LIST_SESSIONS>>;
  at: (iso: string) => string;
  blocked: (kind: 'logout') => boolean;
  onSignOutEverywhere: () => void;
  openSheet: (sheet: SecuritySheet) => void;
  refresh: () => void;
}) {
  const { api } = useSession();
  const mounted = useMounted();
  const [showIdle, setShowIdle] = useState(false);
  const [busy, setBusy] = useState(false);
  const { language } = usePreferences();
  const [note, setNote] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failed | null>(null);
  async function signOut(familyId: string) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    setNote(null);
    try {
      const answer = await api.call(IDENTITY_REVOKE_SESSION_FAMILY, { familyId });
      if (!mounted.current) return;
      if (!answer.ok) return setFailure(answer);
      setNote(answer.data.revoked ? t('deviceEnded') : t('deviceGone'));
      refresh();
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  if (devices.failure || !devices.data)
    return (
      <Panel title={t('devices')}>
        {devices.failure ? <Note name={t('devicesHidden')} sub={t('devicesHiddenWords')} /> : <Loading rows={3} />}
      </Panel>
    );
  const list = byFamily(devices.data.sessions);
  const now = Date.now();
  const isIdle = (device: (typeof list)[number]) => !device.isCurrent && idleSince(device.lastUsedAt, now);
  const folded = list.filter(isIdle).length;
  const shown = showIdle ? list : list.filter((device) => !isIdle(device));
  const others = list.some((device) => !device.isCurrent);
  return (
    <Panel
      title={t('devices')}
      action={
        <>
          <span className="app-label app-t2">{t('signedIn', { count: list.length })}</span>
          {others && (
            <PanelLink plain disabled={blocked('logout')} onPress={onSignOutEverywhere}>
              {t('signOutEverywhere')}
            </PanelLink>
          )}
        </>
      }
    >
      <Rows>
        {shown.map((device) => {
          const name = deviceName(device) ?? t('unknownDevice');
          return (
            <li key={device.familyId}>
              <Row
                lead={lead(PHONE.test(device.userAgent ?? '') ? 'phone' : 'laptop')}
                subApart
                name={name}
                sub={
                  device.isCurrent
                    ? t('thisDeviceNow')
                    : [countryName(device.country, language), at(device.lastUsedAt)].filter(Boolean).join(', ')
                }
                trailing={
                  device.isCurrent ? (
                    <StatusWord tone="done">{t('active')}</StatusWord>
                  ) : (
                    <Act label={t('signOutLabel', { device: name })} disabled={busy} onPress={() => void signOut(device.familyId)}>
                      {t('signOut')}
                    </Act>
                  )
                }
                onPress={() => openSheet({ name: 'devices' })}
              />
            </li>
          );
        })}
      </Rows>
      {failure && <Failure result={failure} />}
      {note && (
        <div role="status">
          <PLine>{note}</PLine>
        </div>
      )}
      {!others && <PLine>{t('onlyThis')}</PLine>}
      {folded > 0 && (
        <PFoot>
          <Key variant="quiet" aria-expanded={showIdle} onClick={() => setShowIdle((value) => !value)}>
            {showIdle ? t('showFewer') : t('showMore', { count: folded })}
          </Key>
        </PFoot>
      )}
    </Panel>
  );
}

function Phishing({
  t,
  phishing,
  log,
  day,
  openSheet,
}: {
  t: T;
  phishing: Read<ProcedureOutput<typeof IDENTITY_PROFILE_ANTI_PHISHING_GET>>;
  log: Read<Log>;
  day: (iso: string) => string;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  const mail = log.data?.lastMail ?? null;
  return (
    <Panel title={t('phishing')}>
      <Body read={phishing} rows={1}>
        {({ code, updatedAt }) =>
          code ? (
            <>
              <Rows>
                <li>
                  <Row
                    lead={lead('mail')}
                    subApart
                    name={code}
                    sub={t('inEveryMail')}
                    trailing={<Act onPress={() => openSheet({ name: 'phishing', start: 'set' })}>{t('changeCode')}</Act>}
                    onPress={() => openSheet({ name: 'phishing' })}
                  />
                </li>
              </Rows>
              <PFoot bare>
                <Key variant="quiet" onClick={() => openSheet({ name: 'phishing', start: 'remove' })}>
                  {t('removeCode')}
                </Key>
              </PFoot>
              {mail && updatedAt && Date.parse(mail.at) >= Date.parse(updatedAt) && (
                <PLine>
                  {t('lastMail', { date: day(mail.at), change: t(`mail_${mail.change}`) })} <b>{t('mailCode', { code })}</b>
                </PLine>
              )}
            </>
          ) : (
            <Rows>
              <li>
                <Row
                  lead={lead('mail')}
                  subApart
                  name={t('noCode')}
                  sub={t('noCodeWhy')}
                  trailing={<Act onPress={() => openSheet({ name: 'phishing', start: 'set' })}>{t('setCode')}</Act>}
                  onPress={() => openSheet({ name: 'phishing' })}
                />
              </li>
            </Rows>
          )
        }
      </Body>
    </Panel>
  );
}

function PostQuantum({ t, pq, revision }: { t: T; pq: Read<{ account: { address: string } | null }>; revision: number }) {
  const { api } = useSession();
  const address = pq.data?.account?.address ?? null;
  const balance = useRead(`pq-balance:${address}`, revision, (signal) =>
    address ? createPqMoneyApi(api).balances(address, signal) : held<never>(),
  );
  const usdc = balance.data ? balance.data.value.find((row) => row.asset === 'USDC')?.total : null;
  return (
    <Panel
      title={t('postQuantum')}
      label={t('postQuantum')}
      action={pq.data ? <StatusWord tone={address ? 'done' : 'plain'}>{address ? t('on') : t('off')}</StatusWord> : undefined}
    >
      <Rows>
        <li>
          <Row
            lead={lead('lock')}
            name={t('postQuantum')}
            label={t('postQuantum')}
            sub={
              usdc ? t('postQuantumHolds', { amount: num.cents(usdc) }) : t(pq.failure || balance.failure ? 'unread' : 'postQuantumSigns')
            }
            chevron
            href="/uc/safe/post-quantum"
          />
        </li>
      </Rows>
    </Panel>
  );
}

function LockRow({
  t,
  lock,
  at,
  openSheet,
}: {
  t: T;
  lock: Read<ProcedureOutput<typeof IDENTITY_SECURITY_LOCK_READ>>;
  at: (iso: string) => string;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  const stage = lock.data ? lockStage(lock.data) : null;
  return (
    <Row
      lead={lead('lock')}
      subApart
      name={t('lock')}
      sub={
        stage === 'unlocking' && lock.data?.unlocksAt
          ? t('lockEnds', { time: at(lock.data.unlocksAt) })
          : stage === 'locked'
            ? t('lockOn')
            : t(lock.failure ? 'unread' : 'lockWhy')
      }
      trailing={
        stage === null ? undefined : stage === 'open' ? (
          <Act onPress={() => openSheet({ name: 'lock', start: 'lock' })}>{t('lockTurnOn')}</Act>
        ) : stage === 'locked' ? (
          <Act onPress={() => openSheet({ name: 'lock', start: 'unlock' })}>{t('lockAsk')}</Act>
        ) : (
          <Act onPress={() => openSheet({ name: 'lock' })}>{t('lockKeep')}</Act>
        )
      }
      onPress={() => openSheet({ name: 'lock' })}
    />
  );
}

const LOG_ICONS: Record<Log['events'][number]['kind'], IconName> = {
  account_made: 'account',
  email_verified: 'mail',
  signed_in: 'laptop',
  api_key_created: 'key',
  api_key_revoked: 'key',
  totp_added: 'shield',
  totp_removed: 'shield',
  totp_replaced: 'shield',
  passkey_added: 'finger',
  passkey_removed: 'finger',
  password_changed: 'lock',
  anti_phishing_set: 'mail',
  anti_phishing_cleared: 'mail',
  account_frozen: 'freeze',
  account_reactivated: 'freeze',
};
const SIGNED_IN = {
  password: 'signed_in_password',
  passkey: 'signed_in_passkey',
  email_code: 'signed_in_email_code',
  device: 'signed_in_device',
  wallet: 'signed_in_wallet',
  social: 'signed_in_social',
} as const;

function LogRows({ events, t, at }: { events: Log['events']; t: T; at: (iso: string) => string }) {
  if (events.length === 0) return <PLine>{t('logEmpty')}</PLine>;
  const words = ({ kind, label }: Log['events'][number]) =>
    kind === 'signed_in' && label && label in SIGNED_IN
      ? t(SIGNED_IN[label as keyof typeof SIGNED_IN])
      : kind === 'api_key_created' && label
        ? t('api_key_created_named', { name: label })
        : t(kind);
  return (
    <Rows>
      {events.map((event, index) => (
        <li key={`${event.kind}:${event.at}:${index}`}>
          <Row
            lead={lead(event.kind === 'signed_in' && PHONE.test(event.userAgent ?? '') ? 'phone' : LOG_ICONS[event.kind])}
            name={words(event)}
            sub={[event.userAgent && deviceName({ userAgent: event.userAgent, device: null }), at(event.at)].filter(Boolean).join(', ')}
          />
        </li>
      ))}
    </Rows>
  );
}

export function SecurityLog() {
  const { t } = copy.useCopy();
  const { api } = useSession();
  const { timeZone } = usePreferences();
  const log = useRead('log-all', 0, (signal) => api.call(IDENTITY_SECURITY_LOG, { limit: SECURITY_LOG_MAX }, { signal }));
  return (
    <section data-testid="security__log" aria-label={t('log')}>
      <Body read={log} rows={LOG_ROWS}>
        {(data) => <LogRows events={data.events} t={t} at={(iso) => dates.stamp(iso, timeZone)} />}
      </Body>
    </section>
  );
}
