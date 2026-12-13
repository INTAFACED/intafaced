import { SECURITY_LOG_MAX } from '@intafaced/contracts/identity-security-log-procedures';
import { useRef, useState, type ReactNode } from 'react';
import {
  Fail,
  Figures,
  Icon,
  Key,
  Meter,
  OnlyOn,
  Panel,
  PanelLink,
  PanelPart,
  PLine,
  ProfileHead,
  Row,
  Rows,
  Sheet,
  Skel,
  StatusWord,
  Tag,
  Tags,
  type IconName,
} from '@intafaced/ui/app';
import type { NOTIFY_STATUS_PAGE_READ } from '@intafaced/contracts/notify-status-page-procedures';
import { IDENTITY_REVOKE_OTHER_SESSIONS } from '@intafaced/contracts/identity-revoke-other-sessions-procedures';
import { IDENTITY_REVOKE_SESSION_FAMILY } from '@intafaced/contracts/identity-revoke-session-family-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { ApiResult } from '../../../shared/api';
import { useFailureWords } from '../../../shared/failure-words';
import { useFocusTrap } from '../../../shared/focus-trap';
import { uiLocales } from '../../../shared/locale';
import { useMounted } from '../../../shared/outside';
import { usePreferences, useResolvedTheme } from '../../../shared/preferences';
import { isTestBuild } from '../../../shared/test-build';
import { num, splitNumber } from '../../../data';
import { compareDecimal, dec, ratio, str, sub, toFixedString, ZERO } from '../../../data/decimal';
import { isHiddenPath } from '../../../app/feature-registry';
import { navigate } from '../../../app/location';
import { useSession } from '../../session';
import { placeIn, venueRates } from '../../public';
import { bpsToPercent } from '../../trade';
import { useEmbeddedWalletStatus } from '../../protocol';
import { agentState, pauseAgents, useAgentNames, type FleetAgent } from '../../more';
import { canDoOf } from '../ApiKeys';
import { apiKeysCopy } from '../api-keys-copy';
import { byFamily, deviceName, type Device } from '../devices-api';
import { accountScreenCopy } from './copy';
import { logLines, onPhone, type LogLine } from './security-events';
import { agoWords, dayWords, whenWords } from './when';
import {
  dataOf,
  useAccountState,
  useFactors,
  useFleet,
  useKeys,
  useLevel,
  useLog,
  useMe,
  useMethods,
  usePostQuantum,
  useProfile,
  useRequests,
  useServices,
  useSessions,
  useVenueFigures,
  useWithdrawLimits,
  type Read,
} from './reads';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type T = ReturnType<typeof accountScreenCopy.useCopy>['t'];

const DETAILS = '/uc/account?at=details';
const LOG_ROWS = 5;
const TOOL_ROWS = 3;
const DEVICE_ROWS = 4;

type Link = { href: string; icon: IconName; name: string; value?: ReactNode };

export function LinkRows({ links, label }: { links: readonly Link[]; label?: string }) {
  const shown = links.filter((link) => !isHiddenPath(link.href.split(/[#?]/)[0]!));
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
const stateOf = (tone: 'done' | 'waiting' | 'live' | 'plain', words: ReactNode) => valueOf(<StatusWord tone={tone}>{words}</StatusWord>);
const twoLines = (first: ReactNode, second?: ReactNode) => (
  <span className="app-row__end app-label app-t2">
    <span>{first}</span>
    {second}
  </span>
);

function PanelFail({ name, reads }: { name: string; reads: readonly Read<unknown>[] }) {
  const failed = reads.find((read) => read.resource.status === 'failed');
  return failed?.resource.status === 'failed' ? (
    <FailRow
      name={name}
      failure={failed.resource.failure}
      retry={() => reads.forEach((read) => read.resource.status === 'failed' && read.reload())}
    />
  ) : null;
}

function FailRow({ name, failure, retry }: { name: string; failure: Failed; retry: () => void }) {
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

export function useHub() {
  return {
    me: useMe(),
    profile: useProfile(),
    methods: useMethods(),
    level: useLevel(),
    state: useAccountState(),
    factors: useFactors(),
    sessions: useSessions(),
    postQuantum: usePostQuantum(),
    wallet: useEmbeddedWalletStatus(),
    log: useLog(),
    keys: useKeys(),
    fleet: useFleet(),
    limits: useWithdrawLimits(),
    requests: useRequests(),
    services: useServices(),
    venue: useVenueFigures(),
  };
}
export type Hub = ReturnType<typeof useHub>;

function levelTag(hub: Hub, t: T): string | null {
  const state = dataOf(hub.state)?.state;
  if (state === 'restricted') return t('State restricted');
  if (state === 'frozen' || state === 'frozen_self') return t('State frozen');
  if (state === 'closed') return t('State closed');
  const level = dataOf(hub.level);
  if (!level) return null;
  if (level.tier === 'basic' && level.tradingOnly) return t('Level basic trading');
  return t(({ none: 'Level none', basic: 'Level basic', full: 'Level full', institutional: 'Level institutional' } as const)[level.tier]);
}

const initials = (name: string) => {
  const words = name
    .replace(/^@/, '')
    .split(/[\s_.-]+/)
    .filter(Boolean);
  return (words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? '').slice(0, 2)).toUpperCase();
};

function volumeFigure(value: string): string {
  return compareDecimal(value, '1') === -1 ? num.coin(value) : splitNumber(num.cents(value)).whole;
}

function Pending({ read, children }: { read: boolean; children: ReactNode }) {
  const { t } = accountScreenCopy.useCopy();
  return read ? children : <span className="app-t3">{t('Not read')}</span>;
}

export function ProfilePanel({ hub }: { hub: Hub }) {
  const { t } = accountScreenCopy.useCopy();
  const { timeZone } = usePreferences();
  const me = dataOf(hub.me);
  const handle = me?.handle ? `@${me.handle}` : null;
  const name = dataOf(hub.profile)?.displayName?.trim() || handle || t('Your account');
  const email = dataOf(hub.methods)?.emailCode.address ?? null;
  const tag = levelTag(hub, t);
  const { venue } = hub;
  const tier = dataOf(venue.tier)?.value ?? null;
  const published = dataOf(venue.fees)?.value ?? null;
  const tierName = tier
    ? (tier.account?.tierName ?? t('Own rates'))
    : venue.owner
      ? null
      : venueRates(null, null, 'perpetual', published).tier;
  const month = dataOf(venue.month)?.value ?? null;
  const volume = venue.mode === 'on' && !venue.owner ? '0' : (month?.volume ?? null);
  return (
    <Panel label={t('Your profile')}>
      <ProfileHead
        href={DETAILS}
        label={t('Account details')}
        mark={me ? initials(name) : <Icon name="account" />}
        name={<span lang={me ? 'und' : undefined}>{name}</span>}
        sub={
          me?.emailVerified === false ? (
            <>
              {email ? <span lang="und">{email} </span> : null}
              <a className="app-door" href={DETAILS}>
                {t('Verify your email')}
              </a>
            </>
          ) : (
            <span lang="und">{email ?? (name === handle ? '' : handle)}</span>
          )
        }
        tags={
          <Tags>
            {tag ? <Tag>{tag}</Tag> : null}
            {isTestBuild() ? <Tag test>{t('TEST')}</Tag> : null}
          </Tags>
        }
      />
      <Figures
        label={t('Your figures')}
        items={[
          { label: t('Fee tier'), value: <Pending read={tierName !== null}>{tierName}</Pending> },
          {
            label: t('30-day volume'),
            value: (
              <Pending read={volume !== null}>
                {volumeFigure(volume ?? '0')} <span className="app-label app-t3">{tier?.schedule.volumeAsset ?? 'USDC'}</span>
              </Pending>
            ),
          },
          {
            label: t('Member since'),
            value: <Pending read={Boolean(me?.createdAt)}>{me?.createdAt ? dayWords(me.createdAt, timeZone) : null}</Pending>,
          },
        ]}
      />
      <PanelFail name={t('Profile unread')} reads={[hub.me, hub.level, hub.methods, venue.tier, venue.month]} />
    </Panel>
  );
}

export function LevelPanel({ hub }: { hub: Hub }) {
  const { t } = accountScreenCopy.useCopy();
  const level = dataOf(hub.level);
  const tier = level?.tier ?? null;
  const limits = dataOf(hub.limits);
  const own = limits?.limits.filter((limit) => limit.tier === tier) ?? [];
  const limit = own.find((one) => one.assetId === 'USDC') ?? own[0] ?? null;
  const leverage = (dataOf(hub.venue.markets)?.value ?? []).reduce((top, market) => Math.max(top, market.maxLeverageBps ?? 0), 0);
  const verifyFirst = tier === 'none';
  return (
    <Panel
      title={t('Your level')}
      label={t('Your level')}
      count={
        tier
          ? t(({ none: 'Short none', basic: 'Short basic', full: 'Short full', institutional: 'Short institutional' } as const)[tier])
          : undefined
      }
      action={
        <PanelLink plain href="/verification">
          {t('Raise it')}
        </PanelLink>
      }
    >
      <Rows label={t('Your level')}>
        <li>
          <Row
            size="one"
            name={t('Withdraw per day')}
            value={
              verifyFirst ? (
                t('After you verify')
              ) : limit && limits?.enforced ? (
                <>
                  {num.coin(limit.rolling24h)} <span className="app-label app-t3">{limit.assetId}</span>
                </>
              ) : limits ? (
                t('No limit set')
              ) : (
                t('Not read')
              )
            }
          />
        </li>
        <li>
          <Row
            size="one"
            name={t('Leverage')}
            value={verifyFirst ? t('After you verify') : leverage > 0 ? t('Up to', { times: num.times(leverage) }) : t('Not read')}
          />
        </li>
      </Rows>
      <PanelFail name={t('Level unread')} reads={[hub.level, hub.limits, hub.venue.markets]} />
    </Panel>
  );
}

export function SecurityPanel({ hub }: { hub: Hub }) {
  const { t } = accountScreenCopy.useCopy();
  const factors = dataOf(hub.factors);
  const seats = dataOf(hub.sessions);
  const quantum = dataOf(hub.postQuantum);
  const walletRead = dataOf(hub.wallet);
  const made = walletRead?.wallet ?? null;
  const devices = seats ? byFamily(seats.sessions).length : null;
  const frozen = (dataOf(hub.state)?.state ?? '').startsWith('frozen');
  const parts = {
    passkey: factors ? factors.passkeys.count > 0 : null,
    twoFactor: factors ? factors.authenticator.on : null,
    backup: made ? Boolean(walletRead?.backedUpAt) : null,
    quantum: quantum?.available ? quantum.account !== null : null,
  };
  const known = Object.values(parts).filter((on) => on !== null);
  const links: Link[] = [
    {
      href: '/uc/safe#security-passkeys',
      icon: 'key',
      name: t('Passkey'),
      value: parts.passkey === null ? undefined : parts.passkey ? stateOf('done', t('On')) : stateOf('waiting', t('notYet')),
    },
    {
      href: '/uc/safe#security-authenticator',
      icon: 'shield',
      name: t('Two-factor'),
      value:
        parts.twoFactor === null ? undefined : parts.twoFactor ? stateOf('done', t('Authenticator app')) : stateOf('waiting', t('notYet')),
    },
    {
      href: '/uc/safe#security-sessions',
      icon: 'phone',
      name: t('Devices'),
      value: devices ? valueOf(t(seats?.nextCursor ? 'Signed in more' : 'Signed in many', { count: devices })) : undefined,
    },
    {
      href: '/wallet/embedded',
      icon: 'money',
      name: t('Wallet backup'),
      value: !walletRead
        ? undefined
        : !made
          ? valueOf(t(hub.venue.owner ? 'In your wallet app' : 'No wallet yet'))
          : walletRead.backedUpAt
            ? stateOf('done', t('Done'))
            : stateOf('waiting', t('notYet')),
    },
    {
      href: '/uc/safe/post-quantum',
      icon: 'lock',
      name: t('Post-quantum account'),
      value: !quantum
        ? undefined
        : !quantum.available
          ? valueOf(t('Not available'))
          : quantum.account
            ? stateOf('done', t('On'))
            : stateOf('waiting', t('notYet')),
    },
    {
      href: '/uc/safe',
      icon: 'lock',
      name: t('Freeze everything'),
      value: frozen ? (
        stateOf('waiting', t('Frozen'))
      ) : (
        <span className="app-row__end app-label app-t2 app-only-l">{t('Freeze words')}</span>
      ),
    },
  ];
  return (
    <Panel
      title={t('Security')}
      label={t('Security')}
      action={
        known.length > 0 ? (
          <span className="app-label app-t2">{t('Parts on', { on: known.filter(Boolean).length, of: known.length })}</span>
        ) : undefined
      }
    >
      <LinkRows links={links} label={t('Security')} />
      <PanelFail name={t('Security unread')} reads={[hub.factors, hub.sessions, hub.postQuantum, hub.wallet]} />
    </Panel>
  );
}

function LogRows({ lines }: { lines: readonly LogLine[] }) {
  const { t } = accountScreenCopy.useCopy();
  const { timeZone } = usePreferences();
  return (
    <Rows label={t('Security log')}>
      {lines.map((line) => (
        <li key={line.id}>
          <Row
            lead={<Icon name={line.icon} small />}
            name={<span lang="und">{line.name}</span>}
            sub={[line.device, whenWords(line.at, timeZone, t, !line.device), line.extra].filter(Boolean).join(', ')}
          />
        </li>
      ))}
    </Rows>
  );
}

function InSheet({ title, onClose, foot, children }: { title: string; onClose: () => void; foot?: ReactNode; children: ReactNode }) {
  const pane = useRef<HTMLDivElement | null>(null);
  useFocusTrap(pane, true, onClose, '[role="dialog"] button');
  return (
    <div ref={pane} tabIndex={-1}>
      <Sheet title={title} onClose={onClose} test={false} foot={foot}>
        {children}
      </Sheet>
    </div>
  );
}

export function LogPanel({ hub }: { hub: Hub }) {
  const { t } = accountScreenCopy.useCopy();
  const [all, setAll] = useState(false);
  const log = dataOf(hub.log);
  const lines = log ? logLines(log.events, dataOf(hub.fleet)?.agents ?? [], t) : null;
  return (
    <Panel
      title={t('Security log')}
      label={t('Security log')}
      action={
        <PanelLink plain disabled={!lines} onPress={() => setAll(true)}>
          {t('All events')}
        </PanelLink>
      }
    >
      {hub.log.resource.status === 'loading' ? <Skel rows={LOG_ROWS} /> : null}
      {lines && lines.length === 0 ? <PLine>{t('Log empty')}</PLine> : null}
      {lines && lines.length > 0 ? <LogRows lines={lines.slice(0, LOG_ROWS)} /> : null}
      <PanelFail name={t('Log unread')} reads={[hub.log]} />
      {all && lines ? (
        <InSheet title={t('Security log')} onClose={() => setAll(false)}>
          <LogRows lines={lines} />
          {log && log.events.length >= SECURITY_LOG_MAX ? <PLine>{t('Log window', { count: log.events.length })}</PLine> : null}
        </InSheet>
      ) : null}
    </Panel>
  );
}

const shortPrefix = (prefix: string) => (prefix.length > 9 ? `${prefix.slice(0, 6)}…${prefix.slice(-2)}` : `${prefix}…`);

function spentOf(allowance: { amount: string; left: string }) {
  const amount = dec(allowance.amount) ?? ZERO;
  const spent = sub(amount, dec(allowance.left) ?? ZERO);
  return { amount: spent, share: Number(toFixedString(ratio(spent, amount) ?? ZERO, 3)) };
}

const AGENT_STATE = {
  running: 'Running',
  paused: 'Paused',
  ready: 'Never run',
  stopped: 'Stopped',
  disabled: 'Disabled',
} as const;

function AgentRow({ agent, onResumed }: { agent: FleetAgent; onResumed: () => void }) {
  const { t } = accountScreenCopy.useCopy();
  const agentName = useAgentNames();
  const { api } = useSession();
  const mounted = useMounted();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  const allowance = typeof agent.allowance === 'string' ? null : agent.allowance;
  const spent = allowance && spentOf(allowance);
  const state = agentState(agent);
  const paused = state === 'paused';
  const href = `/agents/${agent.id}`;
  const name = agentName(agent);

  async function resume() {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const failed = await pauseAgents(api, [agent], false);
    if (!mounted.current) return;
    setBusy(false);
    if (failed && !failed.ok) setFailure(failed);
    else onResumed();
  }

  return (
    <>
      <Row
        href={paused ? undefined : href}
        lead={<Icon name="agent" small />}
        name={
          paused ? (
            <a href={href} lang="und">
              {name}
            </a>
          ) : (
            <span lang="und">{name}</span>
          )
        }
        sub={
          <>
            {allowance
              ? [
                  typeof agent.result === 'string' ? null : t('Orders today', { count: agent.result.today.orders }),
                  t('Limit of', { amount: num.coin(allowance.amount), asset: allowance.asset }),
                ]
                  .filter(Boolean)
                  .join(', ')
              : t(agent.allowance === 'unread' ? 'Limit unread' : 'No trading limit')}
            {allowance ? <Meter share={spent!.share} label={t('Limit used', { name })} /> : null}
          </>
        }
        trailing={twoLines(
          state === 'unread' ? (
            t('Not read')
          ) : (
            <StatusWord tone={state === 'running' ? 'live' : 'plain'}>{t(AGENT_STATE[state])}</StatusWord>
          ),
          paused ? (
            <PanelLink plain disabled={busy} label={t('Resume agent', { name })} onPress={() => void resume()}>
              {t('Resume')}
            </PanelLink>
          ) : allowance ? (
            <span className="app-num">
              {num.coin(str(spent!.amount))} / {num.coin(allowance.amount)}
            </span>
          ) : null,
        )}
      />
      {failure ? <FailRow name={t('Agent still paused')} failure={failure} retry={() => void resume()} /> : null}
    </>
  );
}

export function ToolsPanel({ hub }: { hub: Hub }) {
  const { t } = accountScreenCopy.useCopy();
  const keyCopy = apiKeysCopy.useCopy();
  const { timeZone } = usePreferences();
  const live = dataOf(hub.keys)?.keys.filter((key) => !key.revoked) ?? null;
  const keys = live?.filter((key) => key.kind !== 'agent') ?? null;
  const connected = live?.filter((key) => key.kind === 'agent') ?? [];
  const agents = dataOf(hub.fleet)?.agents ?? null;
  const running = agents?.filter((agent) => agentState(agent) === 'running').length ?? null;
  const tier = dataOf(hub.venue.tier)?.value ?? null;
  const published = dataOf(hub.venue.fees)?.value ?? null;
  const { rates } = venueRates(
    tier?.account ?? null,
    published?.markets.find((m) => m.kind === 'perpetual') ?? null,
    'perpetual',
    published,
  );
  const percent = (rate: typeof rates.takerFeeBps) => (rate.known ? `${bpsToPercent(rate.value)}%` : t('Not read'));
  const place = tier ? placeIn(tier.schedule, tier.account) : null;
  return (
    <Panel title={t('Trading tools')} label={t('Trading tools')}>
      <OnlyOn on="phone">
        <LinkRows
          label={t('Trading tools')}
          links={[
            {
              href: '/uc/safe/api-keys',
              icon: 'key',
              name: t('API keys'),
              value: keys ? valueOf(keys.length === 0 ? t('Keys none') : t('Keys many', { count: keys.length })) : undefined,
            },
            {
              href: '/agents',
              icon: 'agent',
              name: t('Agents'),
              value:
                running === null
                  ? undefined
                  : running > 0
                    ? stateOf('live', t('Agents running', { count: running }))
                    : valueOf(t(agents!.length + connected.length === 0 ? 'Agents none' : 'None running')),
            },
            {
              href: '/fees',
              icon: 'fees',
              name: t('Fees'),
              value: rates.takerFeeBps.known ? valueOf(`${percent(rates.takerFeeBps)} / ${percent(rates.makerFeeBps)}`) : undefined,
            },
          ]}
        />
      </OnlyOn>
      <OnlyOn on="laptop">
        <PanelPart
          title={t('API keys')}
          action={
            <PanelLink icon="plus" plain href="/uc/safe/api-keys/new">
              {t('Create a key')}
            </PanelLink>
          }
        />
        {hub.keys.resource.status === 'loading' ? <Skel rows={1} /> : null}
        {keys?.length === 0 ? <PLine>{t('Keys empty')}</PLine> : null}
        {keys && keys.length > 0 ? (
          <Rows label={t('API keys')}>
            {keys.slice(0, TOOL_ROWS).map((key) => (
              <li key={key.id}>
                <Row
                  href={`/uc/safe/api-keys/${key.id}`}
                  lead={<Icon name="key" small />}
                  name={<span lang="und">{key.name}</span>}
                  sub={t('Key made', { can: keyCopy.t(canDoOf(key.scopes)), day: dayWords(key.createdAt, timeZone) })}
                  trailing={twoLines(
                    key.lastUsedAt ? t('Used', { when: agoWords(key.lastUsedAt, timeZone, t) }) : t('Never used'),
                    <span className="app-mono app-t3" lang="zxx">
                      {shortPrefix(key.prefix)}
                    </span>,
                  )}
                />
              </li>
            ))}
          </Rows>
        ) : null}
        {keys && keys.length > TOOL_ROWS ? (
          <LinkRows links={[{ href: '/uc/safe/api-keys', icon: 'layers', name: t('All keys', { count: keys.length }) }]} />
        ) : null}
        <PanelPart
          title={t('Agents')}
          action={
            <PanelLink icon="plus" plain href="/agents/new">
              {t('New agent')}
            </PanelLink>
          }
        />
        {hub.fleet.resource.status === 'loading' ? <Skel rows={1} /> : null}
        {agents && agents.length + connected.length === 0 ? <PLine>{t('Agents empty')}</PLine> : null}
        {agents && agents.length + connected.length > 0 ? (
          <Rows label={t('Agents')}>
            {agents.slice(0, TOOL_ROWS).map((agent) => (
              <li key={agent.id}>
                <AgentRow agent={agent} onResumed={hub.fleet.reload} />
              </li>
            ))}
            {connected.slice(0, Math.max(0, TOOL_ROWS - agents.length)).map((key) => (
              <li key={key.id}>
                <Row
                  href="/agents/connect"
                  lead={<Icon name="agent" small />}
                  name={<span lang="und">{key.name}</span>}
                  sub={t('Agent made', { can: keyCopy.t(canDoOf(key.scopes)), day: dayWords(key.createdAt, timeZone) })}
                  trailing={twoLines(
                    <StatusWord tone="live">{t('Connected')}</StatusWord>,
                    key.lastUsedAt ? <span>{t('Used', { when: agoWords(key.lastUsedAt, timeZone, t) })}</span> : null,
                  )}
                />
              </li>
            ))}
          </Rows>
        ) : null}
        {agents && agents.length + connected.length > TOOL_ROWS ? (
          <LinkRows links={[{ href: '/agents', icon: 'layers', name: t('All agents', { count: agents.length + connected.length }) }]} />
        ) : null}
        <PanelPart
          title={t('Fees')}
          action={
            <PanelLink plain href="/fees">
              {t('Fee table')}
            </PanelLink>
          }
        />
        <Figures
          label={t('Fees')}
          items={[
            { label: t('Taker'), value: percent(rates.takerFeeBps) },
            { label: t('Maker'), value: percent(rates.makerFeeBps) },
          ]}
        />
        {place?.next ? (
          <Row
            size="one"
            name={t('Next tier', { amount: volumeFigure(place.next.from) })}
            sub={place.share === null ? undefined : <Meter share={place.share} label={t('Next tier progress')} />}
            trailing={place.share === null ? undefined : <span className="app-label app-t2 app-num">{num.share(String(place.share))}</span>}
          />
        ) : null}
      </OnlyOn>
      <PanelFail name={t('Tools unread')} reads={[hub.keys, hub.fleet, hub.venue.fees]} />
    </Panel>
  );
}

export function SignedInPanel({ hub }: { hub: Hub }) {
  const { t } = accountScreenCopy.useCopy();
  const { timeZone } = usePreferences();
  const { api } = useSession();
  const mounted = useMounted();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  const seats = dataOf(hub.sessions);
  const devices = seats ? byFamily(seats.sessions) : [];
  const others = devices.filter((device) => !device.isCurrent);

  async function run(call: () => Promise<ApiResult<unknown>>) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const answer = await call();
    if (!mounted.current) return;
    setBusy(false);
    setAsking(false);
    if (answer.ok) hub.sessions.reload();
    else setFailure(answer);
  }
  const end = (device: Device) => run(() => api.call(IDENTITY_REVOKE_SESSION_FAMILY, { familyId: device.familyId }));

  return (
    <Panel
      title={t('Signed in')}
      label={t('Signed in')}
      count={seats ? t(seats.nextCursor ? 'Devices more' : 'Devices many', { count: devices.length }) : undefined}
      action={
        others.length > 0 ? (
          <PanelLink plain disabled={busy} onPress={() => setAsking(true)}>
            {t('Sign out others')}
          </PanelLink>
        ) : undefined
      }
    >
      {hub.sessions.resource.status === 'loading' ? <Skel rows={1} /> : null}
      <Rows label={t('Signed in')}>
        {devices.slice(0, DEVICE_ROWS).map((device) => {
          const name = deviceName(device) ?? t('Unknown device');
          return (
            <li key={device.familyId}>
              <Row
                lead={<Icon name={onPhone(device.userAgent) ? 'phone' : 'laptop'} small />}
                name={name}
                sub={device.isCurrent ? t('This device now') : agoWords(device.lastUsedAt, timeZone, t)}
                trailing={
                  device.isCurrent ? (
                    stateOf('done', t('Active'))
                  ) : (
                    <PanelLink plain disabled={busy} label={t('Sign out device', { device: name })} onPress={() => void end(device)}>
                      {t('Sign out')}
                    </PanelLink>
                  )
                }
              />
            </li>
          );
        })}
      </Rows>
      {failure ? <FailRow name={t('Device still in')} failure={failure} retry={() => setFailure(null)} /> : null}
      <PanelFail name={t('Devices unread')} reads={[hub.sessions]} />
      {asking ? (
        <InSheet
          title={t('Sign out others')}
          onClose={() => setAsking(false)}
          foot={
            <Key variant="lime" disabled={busy} onClick={() => void run(() => api.call(IDENTITY_REVOKE_OTHER_SESSIONS, {}))}>
              {t('Yes, sign out')}
            </Key>
          }
        >
          <PLine>{t('Others ask')}</PLine>
        </InSheet>
      ) : null}
    </Panel>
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

const SERVICE_WORDS: Record<
  ProcedureOutput<typeof NOTIFY_STATUS_PAGE_READ>['overall'],
  ['done' | 'waiting' | 'plain', 'All working' | 'Some slow' | 'Some down' | 'Mostly down' | 'Maintenance' | 'Not measured']
> = {
  operational: ['done', 'All working'],
  degraded: ['waiting', 'Some slow'],
  partial_outage: ['waiting', 'Some down'],
  major_outage: ['waiting', 'Mostly down'],
  maintenance: ['waiting', 'Maintenance'],
  no_data: ['plain', 'Not measured'],
  none_defined: ['plain', 'Not measured'],
};

function helpLinks(hub: Hub, t: T): Link[] {
  const open = dataOf(hub.requests)?.filter((one) => one.status !== 'resolved' && one.status !== 'closed').length ?? null;
  const overall = dataOf(hub.services)?.overall ?? null;
  return [
    {
      href: '/support/tickets',
      icon: 'help',
      name: t('Help and requests'),
      value: open === null ? undefined : valueOf(open === 0 ? t('Requests none') : t('Requests open', { count: open })),
    },
    {
      href: '/status',
      icon: 'pulse',
      name: t('Status'),
      value: overall ? stateOf(SERVICE_WORDS[overall][0], t(SERVICE_WORDS[overall][1])) : undefined,
    },
    { href: '/developers', icon: 'code', name: t('Developers'), value: valueOf(t('API guide')) },
  ];
}

export function HelpPanel({ hub }: { hub: Hub }) {
  const { t } = accountScreenCopy.useCopy();
  return (
    <Panel title={t('Help')} label={t('Help')}>
      <LinkRows links={helpLinks(hub, t)} />
    </Panel>
  );
}

export function AppPanel({ hub }: { hub: Hub }) {
  const { t } = accountScreenCopy.useCopy();
  const look = useLookWords(t);
  const [help, status, developers] = helpLinks(hub, t);
  return (
    <Panel title={t('App')} label={t('App')}>
      <LinkRows
        links={[
          { href: '/view', icon: 'sliders', name: t('Settings'), value: valueOf(look) },
          { ...help!, name: t('Help') },
          status!,
          { ...developers!, value: undefined },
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
    <div className="app-signout">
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
    </div>
  );
}
