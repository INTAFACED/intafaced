import '@intafaced/ui/app/rooms/security.css';
import { useRef, useState, type ReactNode } from 'react';
import { Icon, Key, PaneRow, PaneStack, Press, Stats, StatusWord, Tag, Workspace, type IconName, type Stat } from '@intafaced/ui/app';
import { IDENTITY_ACCOUNT_COMPROMISED_MINE } from '@intafaced/contracts/identity-account-procedures';
import { IDENTITY_AUTH_SELF_FREEZE_STATUS } from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_FACTOR_STATUS } from '@intafaced/contracts/identity-factor-status-procedures';
import { IDENTITY_LIST_PASSKEYS } from '@intafaced/contracts/identity-list-passkeys-procedures';
import { IDENTITY_LIST_SESSIONS } from '@intafaced/contracts/identity-list-sessions-procedures';
import { IDENTITY_PROFILE_ANTI_PHISHING_GET } from '@intafaced/contracts/identity-profile-procedures';
import { IDENTITY_RECOVERY_KEYS_LIST } from '@intafaced/contracts/identity-recovery-procedures';
import { IDENTITY_REVOKE_SESSION_FAMILY } from '@intafaced/contracts/identity-revoke-session-family-procedures';
import { IDENTITY_SECURITY_LOCK_READ } from '@intafaced/contracts/identity-security-lock-procedures';
import { IDENTITY_SECURITY_LOG } from '@intafaced/contracts/identity-security-log-procedures';
import { IDENTITY_SESSION_SETTINGS } from '@intafaced/contracts/identity-session-settings-procedures';
import { IDENTITY_SIGNIN_METHODS } from '@intafaced/contracts/identity-signin-methods-procedures';
import { IDENTITY_TOTP_MANAGE_STATUS } from '@intafaced/contracts/identity-totp-manage-procedures';
import { IDENTITY_TRUSTED_DEVICES_LIST } from '@intafaced/contracts/identity-trusted-devices-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { ApiKeyList, ApiKeyRecord } from '@intafaced/contracts/api-keys';
import { TRADE_STAFF_ACCESS_MINE } from '@intafaced/contracts/trade-staff-access-procedures';
import { num } from '../../data';
import { NO_FIGURE } from '../../shared/money';
import { betaDropsLink } from '../../app/beta-links';
import { navigate } from '../../app/location';
import type { ApiResult } from '../../shared/api';
import { useMounted } from '../../shared/outside';
import { usePreferences } from '../../shared/preferences';
import { held } from '../../shared/resource';
import { clockTime, stamp } from '../../shared/time';
import { createPostQuantumApi, createPqMoneyApi, shortAddress } from '../protocol';
import { useSession } from '../session';
import { apiKeysCopy } from './api-keys-copy';
import { RevokeSheet, canDoOf, stateOf, type Sheet as RevokeState } from './ApiKeys';
import { changeRefusal, readDeveloperKeys, revokeDeveloperKey } from './developer-keys-api';
import { byFamily, countryName, deviceName } from './devices-api';
import { idleSince } from './identity-session-guards';
import { lockStage } from './security-lock';
import { securityDeskCopy } from './security-desk-copy';
import { securityPanelsCopy } from './security-panels-copy';
import { Failure, Loading, PageBanner } from './security-parts';
import { LOG_ICONS, logWords, useRead, type Read, type SecuritySheet } from './SecurityPanels';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type P = ReturnType<typeof securityPanelsCopy.useCopy>['t'];
type D = ReturnType<typeof securityDeskCopy.useCopy>['t'];
type Factors = ProcedureOutput<typeof IDENTITY_FACTOR_STATUS>;
type Phishing = ProcedureOutput<typeof IDENTITY_PROFILE_ANTI_PHISHING_GET>;

const CODES_MADE = 10;
const LOG_ROWS = 14;
const PHONE = /Android|iPhone|iPad|Mobile/;
const named = (label: string) => deviceName({ userAgent: label, device: label }) ?? label;
const latest = (times: readonly (string | null)[]) =>
  times.reduce<string | null>((last, at) => (at !== null && (last === null || Date.parse(at) > Date.parse(last)) ? at : last), null);

function DeskPane({
  title,
  count,
  tools,
  children,
  fill = false,
  testId,
  label,
}: {
  title: ReactNode;
  count?: ReactNode;
  tools?: ReactNode;
  children: ReactNode;
  fill?: boolean;
  testId?: string;
  label?: string;
}) {
  return (
    <section className="ws-pane sd-pane" data-fill={fill || undefined} data-testid={testId} aria-label={label}>
      <header className="ws-head">
        <h2 className="app-head">{title}</h2>
        {count !== undefined && <span className="ws-sub">{count}</span>}
        {tools !== undefined && <div className="ws-tools">{tools}</div>}
      </header>
      <div className="ws-body sd-body">{children}</div>
    </section>
  );
}

function Lines({ children, tight = false }: { children: ReactNode; tight?: boolean }) {
  return (
    <div className="sd-lines" data-tight={tight || undefined}>
      <ul>{children}</ul>
    </div>
  );
}

function Line({
  icon,
  mark,
  name,
  onPress,
  href,
  label,
  nameTestId,
  what,
  when,
  act,
  testId,
  on,
}: {
  icon?: IconName;
  mark?: boolean;
  name: ReactNode;
  onPress?: () => void;
  href?: string;
  label?: string;
  nameTestId?: string;
  what?: ReactNode;
  when?: ReactNode;
  act?: ReactNode;
  testId?: string;
  on?: boolean;
}) {
  return (
    <li className="sd-line" data-testid={testId} data-on={on === undefined ? undefined : String(on)}>
      <span className="sd-line__mark" aria-hidden="true">
        {mark !== undefined ? (
          <span className="sd-tick" data-on={mark || undefined}>
            {mark ? '✓' : ''}
          </span>
        ) : (
          icon && <Icon name={icon} small />
        )}
      </span>
      {href ? (
        <a className="sd-line__name" href={href} aria-label={label} data-testid={nameTestId}>
          {name}
        </a>
      ) : onPress ? (
        <Press className="sd-line__name" onClick={onPress} data-testid={nameTestId}>
          {name}
        </Press>
      ) : (
        <span className="sd-line__name">{name}</span>
      )}
      <span className="sd-line__what">{what}</span>
      <span className="sd-line__when app-num">{when}</span>
      <span className="sd-line__act">{act}</span>
    </li>
  );
}

const Act = ({ children, onPress, label, disabled }: { children: ReactNode; onPress: () => void; label?: string; disabled?: boolean }) => (
  <Key variant="quiet" aria-label={label} disabled={disabled} onClick={onPress}>
    {children}
  </Key>
);

function Reading<T>({ read, rows = 2, children }: { read: Read<T>; rows?: number; children: (data: T) => ReactNode }) {
  if (read.failure) return <Failure result={read.failure} retry={read.reload} />;
  return read.data === null ? <Loading rows={rows} /> : children(read.data);
}

export type SecurityDeskProps = {
  revision: number;
  checkedAt: number;
  refresh: () => void;
  blocked: (kind: 'options' | 'setup' | 'logout') => boolean;
  openSheet: (sheet: SecuritySheet) => void;
  onSetup: () => void;
  onAddPasskey: () => void;
  onSignOutEverywhere: () => void;
  children?: ReactNode;
};

export function SecurityDesk({
  revision,
  checkedAt,
  refresh,
  blocked,
  openSheet,
  onSetup,
  onAddPasskey,
  onSignOutEverywhere,
  children,
}: SecurityDeskProps) {
  const p = securityPanelsCopy.useCopy().t;
  const d = securityDeskCopy.useCopy().t;
  const { api, userId } = useSession();
  const { timeZone } = usePreferences();
  const at = (iso: string) => stamp(iso, timeZone);
  const day = (iso: string) => stamp(iso, timeZone).split(',')[0] ?? '';

  const factors = useRead('factors', revision, (signal) => api.call(IDENTITY_FACTOR_STATUS, undefined, { signal }));
  const methods = useRead('methods', revision, (signal) => api.call(IDENTITY_SIGNIN_METHODS, {}, { signal }));
  const passkeys = useRead('passkeys', revision, (signal) => api.call(IDENTITY_LIST_PASSKEYS, { limit: 200 }, { signal }));
  const totp = useRead('totp', revision, (signal) => api.call(IDENTITY_TOTP_MANAGE_STATUS, undefined, { signal }));
  const phishing = useRead('phishing', revision, (signal) => api.call(IDENTITY_PROFILE_ANTI_PHISHING_GET, undefined, { signal }));
  const log = useRead('desk-log', revision, (signal) => api.call(IDENTITY_SECURITY_LOG, { limit: LOG_ROWS }, { signal }));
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
  const keys = useRead('keys', revision, (signal) => readDeveloperKeys(api, signal));

  const reads = [factors, methods, passkeys, totp, phishing, log, trusted, recoveryKeys, idle, freeze, lock, compromise, staff, pq];
  const frozenSince = freeze.data?.frozen ? freeze.data.since : null;
  const open = compromise.data?.case ?? null;

  const notes = (
    <>
      {open && (
        <PageBanner
          icon="shield"
          title={p('secured')}
          words={<p>{p(frozenSince ? 'securedFrozen' : 'securedWords', { time: at(open.openedAt) })}</p>}
          actions={<span className="app-label">{p('workThrough')}</span>}
        />
      )}
      {devices.failure && (
        <PageBanner
          role="alert"
          testId="security__devices-failed"
          icon="refresh"
          title={p('devicesFailed')}
          words={<p>{p(reads.some((read) => read.failure) ? 'devicesFailedAlone' : 'devicesFailedWords')}</p>}
          actions={
            <Key variant="grey" onClick={devices.reload}>
              {p('tryAgain')}
            </Key>
          }
        />
      )}
      {frozenSince && !open && (
        <PageBanner
          icon="freeze"
          title={p('youFroze')}
          words={<p>{p('youFrozeWords')}</p>}
          actions={
            <Key variant="grey" onClick={() => openSheet({ name: 'freeze', lift: true })}>
              {p('reactivate')}
            </Key>
          }
        />
      )}
      {children}
    </>
  );

  const side = (
    <>
      <Wrong {...{ p, d, at, freeze, lock, compromise, staff, openSheet, frozenSince }} />
      {open && <AfterCompromise open={open} p={p} at={at} />}
      <PostQuantumPane p={p} d={d} pq={pq} revision={revision} />
      <LogPane p={p} d={d} log={log} at={at} openSheet={openSheet} />
    </>
  );

  return (
    <Workspace label={d('room')} side={side} sideLabel={d('side')} testId="security-desk">
      <div className="sd-notes" aria-label={d('notes')}>
        {notes}
      </div>
      <PaneRow cols="minmax(0, 1.08fr) minmax(0, 1fr)">
        <Standing
          {...{ p, d, at, checkedAt, timeZone, factors, phishing, methods, devices, trusted, keys, staff, log, open, frozenSince }}
          {...{ blocked, onSetup, onAddPasskey, openSheet }}
        />
        <Checklist {...{ p, factors, phishing, openSheet }} />
      </PaneRow>
      <PaneRow cols="minmax(0, 1.08fr) minmax(0, 1fr)" fill>
        <PaneStack>
          <MethodsPane {...{ p, d, at, day, methods, passkeys, totp, log, blocked, onSetup, onAddPasskey, openSheet }} />
          <RecoveryPane {...{ p, totp, recoveryKeys, openSheet }} />
          <PhishingPane {...{ p, phishing, log, day, openSheet }} />
          <IdlePane {...{ p, idle, openSheet }} />
        </PaneStack>
        <PaneStack>
          <DevicesPane {...{ p, d, devices, at, blocked, onSignOutEverywhere, openSheet, refresh }} />
          <TrustedPane {...{ p, d, trusted, at, day, openSheet }} />
          <KeysPane d={d} keys={keys} at={at} />
        </PaneStack>
      </PaneRow>
    </Workspace>
  );
}

const METHOD_KINDS = 7;
function methodsOn(methods: ProcedureOutput<typeof IDENTITY_SIGNIN_METHODS>, authenticator: boolean): number {
  return [
    methods.passkeys > 0,
    authenticator,
    methods.password,
    methods.emailCode.on,
    Boolean(methods.phone),
    methods.wallets.length > 0,
    methods.providers.length > 0,
  ].filter(Boolean).length;
}

function protections(factors: Factors, phishing: Phishing) {
  return [
    ['passkey', factors.passkeys.count > 0],
    ['authenticator', factors.authenticator.on],
    ['backup', factors.passkeys.count > 1],
    ['codes', factors.recoveryCodesLeft > 0],
    ['phishing', Boolean(phishing.code)],
  ] as const;
}

function Standing({
  p,
  d,
  at,
  checkedAt,
  timeZone,
  factors,
  phishing,
  methods,
  devices,
  trusted,
  keys,
  staff,
  log,
  open,
  frozenSince,
  blocked,
  onSetup,
  onAddPasskey,
  openSheet,
}: {
  p: P;
  d: D;
  at: (iso: string) => string;
  checkedAt: number;
  timeZone: ReturnType<typeof usePreferences>['timeZone'];
  factors: Read<Factors>;
  phishing: Read<Phishing>;
  methods: Read<ProcedureOutput<typeof IDENTITY_SIGNIN_METHODS>>;
  devices: Read<ProcedureOutput<typeof IDENTITY_LIST_SESSIONS>>;
  trusted: Read<ProcedureOutput<typeof IDENTITY_TRUSTED_DEVICES_LIST>>;
  keys: Read<ApiKeyList>;
  staff: Read<ProcedureOutput<typeof TRADE_STAFF_ACCESS_MINE>>;
  log: Read<ProcedureOutput<typeof IDENTITY_SECURITY_LOG>>;
  open: unknown;
  frozenSince: string | null;
  blocked: (kind: 'options' | 'setup') => boolean;
  onSetup: () => void;
  onAddPasskey: () => void;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  const ready = factors.data && phishing.data ? protections(factors.data, phishing.data) : null;
  const failed = factors.failure ? factors : phishing.failure ? phishing : null;
  const done = ready ? ready.filter(([, ok]) => ok).length : 0;
  const next = ready?.find(([, ok]) => !ok)?.[0];
  const unknown = (
    <span className="app-t3">
      {NO_FIGURE}
      <span className="app-sr"> {d('unknown')}</span>
    </span>
  );
  const ways =
    methods.data && factors.data
      ? d('protections', { done: methodsOn(methods.data, factors.data.authenticator.on), total: METHOD_KINDS })
      : null;
  const now = Date.now();
  const liveKeys = keys.data ? keys.data.keys.filter((key) => stateOf(key, now) === 'stateActive').length : null;
  const signIn = log.data?.events.find((event) => event.kind === 'signed_in') ?? null;
  const stats: Stat[] = [
    { key: 'ways', label: d('statWays'), value: ways ?? unknown },
    { key: 'devices', label: d('statDevices'), value: devices.data ? byFamily(devices.data.sessions).length : unknown },
    { key: 'trusted', label: d('statTrusted'), value: trusted.data ? trusted.data.devices.length : unknown },
    {
      key: 'keys',
      label: d('statKeys'),
      value:
        liveKeys === null || !keys.data
          ? unknown
          : keys.data.cap.limit === null
            ? liveKeys
            : d('statKeysOf', { live: liveKeys, limit: keys.data.cap.limit }),
    },
    { key: 'staff', label: d('statStaff'), value: staff.data ? staff.data.rows.length : unknown },
    {
      key: 'last',
      label: d('statLast'),
      value: log.data ? (signIn ? at(signIn.at) : d('statNever')) : unknown,
    },
  ];
  const status = open ? p('secured') : frozenSince ? p('frozen') : p('checked', { time: clockTime(checkedAt, timeZone) });
  return (
    <section className="ws-pane sd-standing" aria-labelledby="security-desk-title">
      <header className="ws-head">
        <h1 className="app-title" id="security-desk-title">
          {p('security')}
        </h1>
        <div className="ws-tools">
          <StatusWord tone={open || frozenSince ? 'waiting' : 'done'}>{status}</StatusWord>
        </div>
      </header>
      <div className="ws-body sd-body">
        {failed?.failure ? (
          <div className="sd-score" data-testid="security-desk__score">
            <p className="sd-score__figure app-num">
              {NO_FIGURE}
              <span className="app-sr"> {d('unknown')}</span>
            </p>
            <p className="app-t2">{d('protectionsUnread')}</p>
            <Failure result={failed.failure} retry={failed.reload} />
          </div>
        ) : !ready ? (
          <Loading rows={3} />
        ) : (
          <div className="sd-score" data-testid="security-desk__score">
            <p className="sd-score__figure app-num">
              {d('protections', { done, total: ready.length })} <small>{d('protectionsOn')}</small>
            </p>
            <div className="sd-meter">
              <ol className="sd-strip" aria-label={d('strip')}>
                {ready.map(([key, ok]) => (
                  <li key={key} data-on={ok || undefined}>
                    <b aria-hidden="true">{ok ? '✓' : '○'}</b>
                    <i aria-hidden="true" />
                    <span className="app-sr">{d('stripItem', { name: p(key), state: ok ? d('stripOn') : d('stripOff') })}</span>
                  </li>
                ))}
              </ol>
              <p className="sd-weak" aria-hidden="true">
                {done === ready.length
                  ? d('allOnShort')
                  : d('stillOff', {
                      names: ready
                        .filter(([, ok]) => !ok)
                        .map(([key]) => p(key))
                        .join(', '),
                    })}
              </p>
            </div>
          </div>
        )}
        <Stats items={stats} />
        {ready && (
          <div className="sd-first" data-done={next ? undefined : true}>
            <span className="sd-first__label">{d('doFirst')}</span>
            {next ? (
              <>
                <span className="sd-first__what">
                  <b>{p(next)}</b> <span className="app-t2">{p(`${next}Why`)}</span>
                </span>
                <span className="sd-first__act">
                  {next === 'authenticator' ? (
                    <>
                      <Key variant="lime" disabled={blocked('setup')} onClick={onSetup}>
                        {p('startAuthenticator')}
                      </Key>
                      <span className="app-label app-t2">{p('aboutTwoMinutes')}</span>
                    </>
                  ) : next === 'codes' ? (
                    <Key variant="lime" onClick={() => openSheet({ name: 'authenticator' })}>
                      {p('makeCodes')}
                    </Key>
                  ) : next === 'phishing' ? (
                    <Key variant="lime" onClick={() => openSheet({ name: 'phishing', start: 'set' })}>
                      {p('setCode')}
                    </Key>
                  ) : (
                    <Key variant="lime" disabled={blocked('options')} onClick={onAddPasskey}>
                      {p('addPasskey')}
                    </Key>
                  )}
                </span>
              </>
            ) : (
              <span className="sd-first__what app-t2">{d('allOn')}</span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function Checklist({
  p,
  factors,
  phishing,
  openSheet,
}: {
  p: P;
  factors: Read<Factors>;
  phishing: Read<Phishing>;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  const failed = factors.failure ? factors : phishing.failure ? phishing : null;
  if (failed?.failure || !factors.data || !phishing.data)
    return (
      <DeskPane title={p('checklist')}>
        {failed?.failure ? <Failure result={failed.failure} retry={failed.reload} /> : <Loading rows={5} />}
      </DeskPane>
    );
  const items = protections(factors.data, phishing.data);
  const done = items.filter(([, ok]) => ok).length;
  return (
    <DeskPane title={p('checklist')} tools={<span className="app-label app-t2">{p('doneOf', { done, total: items.length })}</span>}>
      <Lines>
        {items.map(([key, ok]) => (
          <Line
            key={key}
            mark={ok}
            name={p(key)}
            what={p(`${key}Why`)}
            on={ok}
            act={ok ? <StatusWord tone="done">{p('done')}</StatusWord> : <Tag>{p('toDo')}</Tag>}
          />
        ))}
      </Lines>
      <p className="sd-sub">{p('confirmBefore')}</p>
      <Lines>
        {factors.data.secondStepRequired.floor.map((action) => (
          <Line
            key={action}
            icon={action === 'money_out' ? 'withdraw' : 'shield'}
            name={p(action)}
            onPress={() => openSheet({ name: 'checklist' })}
            act={<Tag>{p('required')}</Tag>}
          />
        ))}
      </Lines>
    </DeskPane>
  );
}

function MethodsPane({
  p,
  d,
  at,
  day,
  methods,
  passkeys,
  totp,
  log,
  blocked,
  onSetup,
  onAddPasskey,
  openSheet,
}: {
  p: P;
  d: D;
  at: (iso: string) => string;
  day: (iso: string) => string;
  methods: Read<ProcedureOutput<typeof IDENTITY_SIGNIN_METHODS>>;
  passkeys: Read<ProcedureOutput<typeof IDENTITY_LIST_PASSKEYS>>;
  totp: Read<ProcedureOutput<typeof IDENTITY_TOTP_MANAGE_STATUS>>;
  log: Read<ProcedureOutput<typeof IDENTITY_SECURITY_LOG>>;
  blocked: (kind: 'options' | 'setup') => boolean;
  onSetup: () => void;
  onAddPasskey: () => void;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  const failed = [methods, passkeys, totp].find((read) => read.failure);
  const body = () => {
    if (failed?.failure)
      return <Failure result={failed.failure} retry={() => [methods, passkeys, totp].forEach((read) => read.failure && read.reload())} />;
    if (!methods.data || !passkeys.data || !totp.data) return <Loading rows={7} />;
    const ways = methods.data;
    const keys = passkeys.data.passkeys;
    const changedAt = log.data?.passwordChangedAt ?? null;
    const canStop = ways.password && totp.data.enabled && keys.length > 0;
    const keyUsed = latest(keys.map((key) => key.lastUsedAt));
    const usedWord = (time: string | null) => (time ? d('used', { time: at(time) }) : d('notUsed'));
    return (
      <Lines>
        <Line
          icon="finger"
          name={p('passkeys')}
          onPress={() => openSheet({ name: 'passkeys' })}
          on={keys.length > 0}
          what={
            keys.length === 0
              ? p('noPasskeys')
              : d('passkeysUsed', { count: keys.length, names: keys.map((key) => key.label ?? p('unnamedPasskey')).join(', ') })
          }
          when={keys.length === 0 ? undefined : usedWord(keyUsed)}
          act={
            <Act disabled={blocked('options')} onPress={onAddPasskey}>
              {p('addPasskey')}
            </Act>
          }
        />
        <Line
          icon="shield"
          name={p('authenticatorApp')}
          onPress={() => openSheet({ name: 'authenticator' })}
          on={totp.data.enabled}
          what={totp.data.enabled ? (totp.data.enrolledAt ? p('onSince', { date: day(totp.data.enrolledAt) }) : p('on')) : p('notSetUp')}
          act={
            totp.data.enabled ? (
              <StatusWord tone="done">{p('on')}</StatusWord>
            ) : (
              <Act disabled={blocked('setup')} onPress={onSetup}>
                {p('setUp')}
              </Act>
            )
          }
        />
        <Line
          icon="lock"
          name={p('password')}
          onPress={() => openSheet(ways.password ? { name: 'password' } : { name: 'methods', start: 'password' })}
          on={ways.password}
          what={ways.password ? (changedAt ? p('changedOn', { date: day(changedAt) }) : p('passwordSet')) : p('passwordNotSet')}
          act={
            !ways.password ? undefined : canStop ? (
              <Act onPress={() => openSheet({ name: 'methods', start: 'stopPassword' })}>{p('stopPassword')}</Act>
            ) : (
              <Act onPress={() => openSheet({ name: 'password' })}>{p('changePassword')}</Act>
            )
          }
        />
        <Line
          icon="mail"
          name={d('emailCode')}
          onPress={() => openSheet({ name: 'methods' })}
          on={ways.emailCode.on}
          what={ways.emailCode.on && ways.emailCode.address ? <bdi lang="und">{ways.emailCode.address}</bdi> : d('emailCodeOff')}
          act={ways.emailCode.on ? <StatusWord tone="done">{p('on')}</StatusWord> : undefined}
        />
        <Line
          icon="phone"
          name={p('phone')}
          onPress={() => openSheet({ name: 'methods' })}
          on={Boolean(ways.phone)}
          what={ways.phone ? <bdi lang="und">{ways.phone}</bdi> : p('noneLinked')}
          act={
            ways.phone ? (
              <StatusWord tone="done">{p('linked')}</StatusWord>
            ) : (
              <Act onPress={() => openSheet({ name: 'methods', start: 'phone' })}>{p('linkPhone')}</Act>
            )
          }
        />
        <Line
          icon="wallet"
          name={p('wallets')}
          onPress={() => openSheet({ name: 'methods' })}
          on={ways.wallets.length > 0}
          what={
            ways.wallets.length > 0
              ? p('walletCount', {
                  count: ways.wallets.length,
                  list: ways.wallets.map((wallet) => shortAddress(wallet.address)).join(', '),
                })
              : p('noneLinked')
          }
          when={ways.wallets[0] ? d('since', { date: day(ways.wallets[0].linkedAt) }) : undefined}
          act={<Act onPress={() => openSheet({ name: 'methods', start: 'wallet' })}>{p('linkWallet')}</Act>}
        />
        <Line
          icon="account"
          name={p('social')}
          onPress={() => openSheet({ name: 'methods' })}
          on={ways.providers.length > 0}
          what={ways.providers.length > 0 ? ways.providers.join(', ') : p('noneLinked')}
          act={<Act onPress={() => openSheet({ name: 'methods', start: 'social' })}>{p('linkSocial')}</Act>}
        />
        <Line
          icon="finger"
          name={p('passkeyAfter')}
          onPress={() => openSheet({ name: 'passkeys' })}
          on={passkeys.data.secondStep}
          what={passkeys.data.secondStep ? p('everySignIn') : p('off')}
          act={
            passkeys.data.secondStep ? (
              <StatusWord tone="done">{p('on')}</StatusWord>
            ) : (
              <Act onPress={() => openSheet({ name: 'passkeys', secondStep: keys.length > 0 })}>{p('askPasskey')}</Act>
            )
          }
        />
      </Lines>
    );
  };
  const count = methods.data ? methodsOn(methods.data, totp.data?.enabled === true) : undefined;
  return (
    <DeskPane title={p('methods')} count={count === undefined ? undefined : d('protections', { done: count, total: METHOD_KINDS })}>
      {body()}
    </DeskPane>
  );
}

function RecoveryPane({
  p,
  totp,
  recoveryKeys,
  openSheet,
}: {
  p: P;
  totp: Read<ProcedureOutput<typeof IDENTITY_TOTP_MANAGE_STATUS>>;
  recoveryKeys: Read<ProcedureOutput<typeof IDENTITY_RECOVERY_KEYS_LIST>>;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  const keys = recoveryKeys.data;
  return (
    <DeskPane title={p('recovery')}>
      <Lines>
        <Line
          icon="doc"
          name={p('codes')}
          onPress={() => openSheet({ name: 'authenticator' })}
          on={totp.data ? totp.data.enabled && totp.data.recoveryCodesLeft > 0 : undefined}
          what={
            totp.failure
              ? p('unread')
              : !totp.data
                ? undefined
                : totp.data.enabled
                  ? totp.data.recoveryCodesLeft > 0
                    ? p('codesLeft', { left: totp.data.recoveryCodesLeft, total: CODES_MADE })
                    : p('codesUsed')
                  : p('codesNone')
          }
          act={
            totp.data?.enabled && totp.data.recoveryCodesLeft > 0 ? (
              <StatusWord tone="done">{p('saved')}</StatusWord>
            ) : totp.data ? (
              <Tag>{p('toDo')}</Tag>
            ) : undefined
          }
        />
        <Line
          icon="people"
          name={p('keys')}
          onPress={() => openSheet({ name: 'recoveryKeys' })}
          on={keys ? keys.ready : undefined}
          what={
            keys?.ready && keys.heir && keys.threshold
              ? p('keysHeld', { heir: `@${keys.heir.handle.replace(/^@/, '')}`, count: keys.activeKeys, threshold: keys.threshold })
              : keys && keys.activeKeys > 0
                ? p('keysMade', { count: keys.activeKeys })
                : p(recoveryKeys.failure ? 'unread' : 'keysNone')
          }
          act={
            recoveryKeys.failure ? undefined : keys?.ready ? (
              <StatusWord tone="done">{p('set')}</StatusWord>
            ) : (
              <Act onPress={() => openSheet({ name: 'recoveryKeys' })}>{p('makeKey')}</Act>
            )
          }
        />
        <Line icon="help" name={p('codesHelp')} onPress={() => openSheet({ name: 'codes' })} />
      </Lines>
    </DeskPane>
  );
}

function PhishingPane({
  p,
  phishing,
  log,
  day,
  openSheet,
}: {
  p: P;
  phishing: Read<Phishing>;
  log: Read<ProcedureOutput<typeof IDENTITY_SECURITY_LOG>>;
  day: (iso: string) => string;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  const mail = log.data?.lastMail ?? null;
  return (
    <DeskPane title={p('phishing')}>
      <Reading read={phishing} rows={1}>
        {({ code, updatedAt }) => (
          <>
            <Lines>
              {code ? (
                <Line
                  icon="mail"
                  name={<bdi lang="und">{code}</bdi>}
                  onPress={() => openSheet({ name: 'phishing' })}
                  on
                  what={p('inEveryMail')}
                  act={
                    <>
                      <Act onPress={() => openSheet({ name: 'phishing', start: 'set' })}>{p('changeCode')}</Act>
                      <Act onPress={() => openSheet({ name: 'phishing', start: 'remove' })}>{p('removeCode')}</Act>
                    </>
                  }
                />
              ) : (
                <Line
                  icon="mail"
                  name={p('noCode')}
                  onPress={() => openSheet({ name: 'phishing' })}
                  on={false}
                  what={p('noCodeWhy')}
                  act={<Act onPress={() => openSheet({ name: 'phishing', start: 'set' })}>{p('setCode')}</Act>}
                />
              )}
            </Lines>
            {code && mail && updatedAt && Date.parse(mail.at) >= Date.parse(updatedAt) && (
              <p className="sd-sub">
                {p('lastMail', { date: day(mail.at), change: p(`mail_${mail.change}`) })} <b>{p('mailCode', { code })}</b>
              </p>
            )}
          </>
        )}
      </Reading>
    </DeskPane>
  );
}

function IdlePane({
  p,
  idle,
  openSheet,
}: {
  p: P;
  idle: Read<ProcedureOutput<typeof IDENTITY_SESSION_SETTINGS>>;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  return (
    <DeskPane title={p('idle')}>
      <Reading read={idle} rows={1}>
        {({ appliedIdleSeconds, range }) => {
          const limits = { min: range.minSeconds / 60, max: range.maxSeconds / 60 };
          return (
            <Lines>
              <Line
                icon="clock"
                name={p('idleRow')}
                onPress={() => openSheet({ name: 'idle' })}
                what={appliedIdleSeconds === null ? p('idleUnset', limits) : p('idleNow', { now: appliedIdleSeconds / 60, ...limits })}
              />
            </Lines>
          );
        }}
      </Reading>
    </DeskPane>
  );
}

function DevicesPane({
  p,
  d,
  devices,
  at,
  blocked,
  onSignOutEverywhere,
  openSheet,
  refresh,
}: {
  p: P;
  d: D;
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
      setNote(answer.data.revoked ? p('deviceEnded') : p('deviceGone'));
      refresh();
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  if (devices.failure || !devices.data)
    return (
      <DeskPane title={p('devices')}>{devices.failure ? <p className="sd-sub">{p('devicesHidden')}</p> : <Loading rows={3} />}</DeskPane>
    );
  const list = byFamily(devices.data.sessions);
  const now = Date.now();
  const isIdle = (device: (typeof list)[number]) => !device.isCurrent && idleSince(device.lastUsedAt, now);
  const folded = list.filter(isIdle).length;
  const shown = showIdle ? list : list.filter((device) => !isIdle(device));
  const others = list.some((device) => !device.isCurrent);
  return (
    <DeskPane
      title={p('devices')}
      count={p('signedIn', { count: list.length })}
      tools={
        others ? (
          <Key variant="quiet" disabled={blocked('logout')} onClick={onSignOutEverywhere}>
            {p('signOutEverywhere')}
          </Key>
        ) : undefined
      }
    >
      <Lines>
        {shown.map((device) => {
          const name = deviceName(device) ?? p('unknownDevice');
          return (
            <Line
              key={device.familyId}
              icon={PHONE.test(device.userAgent ?? '') ? 'phone' : 'laptop'}
              name={name}
              onPress={() => openSheet({ name: 'devices' })}
              what={device.isCurrent ? p('thisDeviceNow') : (countryName(device.country, language) ?? d('unknown'))}
              when={device.isCurrent ? d('now') : at(device.lastUsedAt)}
              act={
                device.isCurrent ? (
                  <StatusWord tone="done">{p('active')}</StatusWord>
                ) : (
                  <Act label={p('signOutLabel', { device: name })} disabled={busy} onPress={() => void signOut(device.familyId)}>
                    {p('signOut')}
                  </Act>
                )
              }
            />
          );
        })}
      </Lines>
      {failure && <Failure result={failure} />}
      {note && (
        <p className="sd-sub" role="status">
          {note}
        </p>
      )}
      {!others && <p className="sd-sub">{p('onlyThis')}</p>}
      {folded > 0 && (
        <p className="sd-sub">
          <Key variant="quiet" aria-expanded={showIdle} onClick={() => setShowIdle((value) => !value)}>
            {showIdle ? p('showFewer') : p('showMore', { count: folded })}
          </Key>
        </p>
      )}
    </DeskPane>
  );
}

function TrustedPane({
  p,
  d,
  trusted,
  at,
  day,
  openSheet,
}: {
  p: P;
  d: D;
  trusted: Read<ProcedureOutput<typeof IDENTITY_TRUSTED_DEVICES_LIST>>;
  at: (iso: string) => string;
  day: (iso: string) => string;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  return (
    <DeskPane title={p('trusted')} count={trusted.data ? trusted.data.devices.length : undefined}>
      <Reading read={trusted} rows={2}>
        {({ devices }) =>
          devices.length === 0 ? (
            <p className="sd-sub">{d('trustedNone')}</p>
          ) : (
            <Lines>
              {devices.map((device) => (
                <Line
                  key={device.id}
                  icon={PHONE.test(device.label) ? 'phone' : 'laptop'}
                  name={named(device.label)}
                  onPress={() => openSheet({ name: 'devices' })}
                  what={p('trustedOn', { date: day(device.firstSeenAt) })}
                  when={device.current ? d('now') : d('trustedSeen', { time: at(device.lastSeenAt) })}
                  act={
                    <Act
                      label={p('removeLabel', { device: named(device.label) })}
                      onPress={() => openSheet({ name: 'devices', remove: { id: device.id, label: named(device.label) } })}
                    >
                      {p('remove')}
                    </Act>
                  }
                />
              ))}
            </Lines>
          )
        }
      </Reading>
    </DeskPane>
  );
}

function KeysPane({ d, keys, at }: { d: D; keys: Read<ApiKeyList>; at: (iso: string) => string }) {
  const k = apiKeysCopy.useCopy().t;
  const { api } = useSession();
  const [sheet, setSheet] = useState<RevokeState | null>(null);
  const [notice, setNotice] = useState<'revokeDone' | 'revokeUncertain' | null>(null);
  const sending = useRef(false);
  const now = Date.now();
  async function revoke(reason: string) {
    if (!sheet || sending.current) return;
    sending.current = true;
    const target = sheet.key;
    setSheet({ ...sheet, busy: true, refusal: null, failure: null });
    try {
      const answer = await revokeDeveloperKey(api, target.id, reason);
      if (answer.ok || answer.reason === 'uncertain') {
        setSheet(null);
        setNotice(answer.ok ? 'revokeDone' : 'revokeUncertain');
        keys.reload();
        return;
      }
      const named = changeRefusal(answer);
      setSheet({ key: target, busy: false, refusal: named, failure: named ? null : answer });
    } finally {
      sending.current = false;
    }
  }
  const shown = keys.data ? keys.data.keys.filter((key) => !key.revoked) : [];
  const closed = keys.data ? keys.data.keys.length - shown.length : 0;
  const ips = (key: ApiKeyRecord) =>
    key.ipAllowlist.length === 0
      ? d('anyAddress')
      : key.ipAllowlist.length === 1
        ? d('oneFrom', { ip: key.ipAllowlist.join('') })
        : d('onlyFrom', { count: key.ipAllowlist.length });
  return (
    <DeskPane
      title={d('keysTitle')}
      count={keys.data ? shown.length : undefined}
      tools={
        <a className="app-link" href="/uc/safe/api-keys">
          {d('keysAll')}
          <Icon name="chev" small />
        </a>
      }
    >
      {notice && (
        <p className="sd-sub" role="status">
          {k(notice)}
        </p>
      )}
      {keys.failure ? (
        <Failure result={keys.failure} retry={keys.reload} />
      ) : !keys.data ? (
        <Loading rows={3} />
      ) : shown.length === 0 ? (
        <p className="sd-sub">{d('keysNone')}</p>
      ) : (
        <Lines>
          {shown.map((key) => {
            const state = stateOf(key, now);
            return (
              <Line
                key={key.id}
                icon={key.kind === 'agent' ? 'agent' : 'key'}
                name={
                  <>
                    <bdi lang="und">{key.name}</bdi>
                    {key.kind === 'agent' && <Tag>{k('agentBadge')}</Tag>}
                  </>
                }
                href={`/uc/safe/api-keys/${key.id}`}
                on={state === 'stateActive'}
                what={
                  <>
                    {k(canDoOf(key.scopes))} · <bdi lang="und">{ips(key)}</bdi>
                  </>
                }
                when={key.lastUsedAt === null ? d('notUsed') : at(key.lastUsedAt)}
                act={
                  state === 'stateActive' ? (
                    <Act
                      label={`${k('revoke')} ${key.name}`}
                      disabled={sheet !== null}
                      onPress={() => {
                        setNotice(null);
                        setSheet({ key, busy: false, refusal: null, failure: null });
                      }}
                    >
                      {k('revoke')}
                    </Act>
                  ) : (
                    <StatusWord>{k(state)}</StatusWord>
                  )
                }
              />
            );
          })}
        </Lines>
      )}
      {closed > 0 && <p className="sd-sub">{d('keysClosed', { count: closed })}</p>}
      {sheet && <RevokeSheet sheet={sheet} onClose={() => !sheet.busy && setSheet(null)} onSubmit={(reason) => void revoke(reason)} />}
    </DeskPane>
  );
}

function Wrong({
  p,
  d,
  at,
  freeze,
  lock,
  compromise,
  staff,
  openSheet,
  frozenSince,
}: {
  p: P;
  d: D;
  at: (iso: string) => string;
  freeze: Read<ProcedureOutput<typeof IDENTITY_AUTH_SELF_FREEZE_STATUS>>;
  lock: Read<ProcedureOutput<typeof IDENTITY_SECURITY_LOCK_READ>>;
  compromise: Read<ProcedureOutput<typeof IDENTITY_ACCOUNT_COMPROMISED_MINE>>;
  staff: Read<ProcedureOutput<typeof TRADE_STAFF_ACCESS_MINE>>;
  openSheet: (sheet: SecuritySheet) => void;
  frozenSince: string | null;
}) {
  const stage = lock.data ? lockStage(lock.data) : null;
  return (
    <DeskPane title={p('wrong')} testId="security-desk__wrong">
      {compromise.failure && <Failure result={compromise.failure} retry={compromise.reload} />}
      <Lines tight>
        <Line
          icon="freeze"
          name={p('freeze')}
          onPress={() => openSheet({ name: 'freeze' })}
          what={frozenSince ? p('frozenBy', { time: at(frozenSince) }) : p(freeze.failure ? 'unread' : 'freezeWhy')}
          act={frozenSince ? <StatusWord tone="waiting">{p('frozen')}</StatusWord> : undefined}
        />
        <Line
          icon="lock"
          name={p('lock')}
          onPress={() => openSheet({ name: 'lock' })}
          what={
            stage === 'unlocking' && lock.data?.unlocksAt
              ? p('lockEnds', { time: at(lock.data.unlocksAt) })
              : stage === 'locked'
                ? p('lockOn')
                : p(lock.failure ? 'unread' : 'lockWhy')
          }
          act={
            stage === null ? undefined : stage === 'open' ? (
              <Act onPress={() => openSheet({ name: 'lock', start: 'lock' })}>{p('lockTurnOn')}</Act>
            ) : stage === 'locked' ? (
              <Act onPress={() => openSheet({ name: 'lock', start: 'unlock' })}>{p('lockAsk')}</Act>
            ) : (
              <Act onPress={() => openSheet({ name: 'lock' })}>{p('lockKeep')}</Act>
            )
          }
        />
        <Line icon="shield" name={p('compromised')} href="/uc/safe/compromised" what={p('compromisedWhy')} />
        <Line icon="globe" name={p('channels')} onPress={() => openSheet({ name: 'channels' })} what={p('channelsWhy')} />
        <Line
          icon="people"
          name={p('staff')}
          href="/uc/safe/staff-access"
          nameTestId="staff-access-link"
          what={
            staff.data
              ? staff.data.rows[0]
                ? p('staffLooks', { count: staff.data.rows.length, time: at(staff.data.rows[0].occurredAt) })
                : p('staffNone')
              : p(staff.failure ? 'unread' : 'staffUnread')
          }
          act={
            staff.data ? (
              <span className="app-num">{staff.data.rows.length}</span>
            ) : (
              <span className="app-t3">
                {NO_FIGURE}
                <span className="app-sr"> {d('unknown')}</span>
              </span>
            )
          }
        />
      </Lines>
    </DeskPane>
  );
}

function AfterCompromise({
  open,
  p,
  at,
}: {
  open: NonNullable<ProcedureOutput<typeof IDENTITY_ACCOUNT_COMPROMISED_MINE>['case']>;
  p: P;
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
  return (
    <DeskPane
      title={p('after')}
      tools={<span className="app-label app-t2">{p('doneOf', { done, total: open.checklist.length + 2 })}</span>}
    >
      <Lines tight>
        <Line mark name={p('endedAll')} what={at(open.openedAt)} act={<StatusWord tone="done">{p('done')}</StatusWord>} />
        {open.checklist.map(({ item, doneAt }) => (
          <Line
            key={item}
            mark={doneAt !== null}
            name={p(`case_${item}`)}
            href={doneAt || betaDropsLink(links[item]) ? undefined : links[item]}
            what={doneAt ? at(doneAt) : p('toDo')}
            act={doneAt ? <StatusWord tone="done">{p('done')}</StatusWord> : undefined}
          />
        ))}
        <Line
          mark={reported !== null}
          name={p('report')}
          what={reported ? at(reported) : p('reportWhy')}
          act={
            reported ? (
              <StatusWord tone="done">{p('done')}</StatusWord>
            ) : (
              <Key variant="quiet" onClick={() => navigate('/uc/safe/compromised')}>
                {p('file')}
              </Key>
            )
          }
        />
      </Lines>
    </DeskPane>
  );
}

function PostQuantumPane({ p, d, pq, revision }: { p: P; d: D; pq: Read<{ account: { address: string } | null }>; revision: number }) {
  const { api } = useSession();
  const address = pq.data?.account?.address ?? null;
  const balance = useRead(`pq-balance:${address}`, revision, (signal) =>
    address ? createPqMoneyApi(api).balances(address, signal) : held<never>(),
  );
  const usdc = balance.data ? balance.data.value.find((row) => row.asset === 'USDC')?.total : null;
  return (
    <DeskPane
      title={p('postQuantum')}
      label={p('postQuantum')}
      tools={pq.data ? <StatusWord tone={address ? 'done' : 'plain'}>{address ? p('on') : p('off')}</StatusWord> : undefined}
    >
      <Lines tight>
        <Line
          icon="lock"
          name={p('postQuantum')}
          label={p('postQuantum')}
          href="/uc/safe/post-quantum"
          what={
            address
              ? d('pqAddress', { address: shortAddress(address) })
              : pq.data
                ? p('postQuantumSigns')
                : p(pq.failure ? 'unread' : 'postQuantumSigns')
          }
          act={
            usdc ? (
              <span className="app-num">{d('pqHolds', { amount: num.exact(usdc) })}</span>
            ) : address && (balance.failure || pq.failure) ? (
              <span className="app-t3">
                {NO_FIGURE}
                <span className="app-sr"> {d('unknown')}</span>
              </span>
            ) : undefined
          }
        />
      </Lines>
    </DeskPane>
  );
}

function LogPane({
  p,
  d,
  log,
  at,
  openSheet,
}: {
  p: P;
  d: D;
  log: Read<ProcedureOutput<typeof IDENTITY_SECURITY_LOG>>;
  at: (iso: string) => string;
  openSheet: (sheet: SecuritySheet) => void;
}) {
  return (
    <DeskPane
      title={p('log')}
      fill
      count={log.data && log.data.events.length > 0 ? d('logMore', { count: log.data.events.length }) : undefined}
      tools={
        <Key variant="quiet" onClick={() => openSheet({ name: 'events' })}>
          {p('allEvents')}
        </Key>
      }
    >
      <Reading read={log} rows={6}>
        {({ events }) =>
          events.length === 0 ? (
            <p className="sd-sub">{p('logEmpty')}</p>
          ) : (
            <Lines tight>
              {events.map((event, index) => (
                <Line
                  key={`${event.kind}:${event.at}:${index}`}
                  icon={event.kind === 'signed_in' && PHONE.test(event.userAgent ?? '') ? 'phone' : LOG_ICONS[event.kind]}
                  name={logWords(p, event)}
                  what={event.userAgent ? deviceName({ userAgent: event.userAgent, device: null }) : undefined}
                  act={<span className="app-num app-t2">{at(event.at)}</span>}
                />
              ))}
            </Lines>
          )
        }
      </Reading>
    </DeskPane>
  );
}
