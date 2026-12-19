import type { ApiKeyList, ApiKeyRecord } from '@intafaced/contracts/api-keys';
import { IDENTITY_DEVELOPER_KEYS_CALLS } from '@intafaced/contracts/identity-developer-keys-procedures';
import { Fail, Icon, Key, Note, OnlyOn, Panel, PanelKeys, PanelLink, Row, Rows, Skel, StatusWord, TierProgress } from '@intafaced/ui/app';
import { readStatusFeed } from '../../shared/notify-reads';
import { readServerClock } from '../../shared/server-clock';
import { readKeyUsage } from '../account';
import { useSession } from '../session';
import { homeCopy, type HomeT } from './developers-home-copy';
import { liveCopy } from './developers-live-copy';
import { readStreamTiming } from './developers-streams';
import { shortDay, utcToday } from './home-format';
import { readRateTiers } from './rate-limits/rate-limits-api';
import { readSandboxes } from './sandbox/sandbox-api';
import { useRead, type Read } from './use-read';

const SHOWN = 3;
const SIGN_IN = '/login?next=%2Fdevelopers';

export type KeysRead = { kind: 'signed-out' } | { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; live: readonly ApiKeyRecord[] };

const usedAt = (key: ApiKeyRecord) => (key.lastUsedAt ? Date.parse(key.lastUsedAt) : 0);

export function liveKeys(list: ApiKeyList, now: number = Date.now()): ApiKeyRecord[] {
  return list.keys
    .filter((key) => !key.revoked && (key.expiresAt === null || Date.parse(key.expiresAt) > now))
    .sort((one, other) => usedAt(other) - usedAt(one));
}

function mayDo(key: ApiKeyRecord, t: HomeT): string {
  if (key.kind === 'agent') return t('keyAgent');
  if (key.mode === 'sandbox') return t('keySandbox');
  if (key.scopes.every((scope) => scope.endsWith(':read'))) return t('keyReadOnly');
  if (key.scopes.includes('trade:write')) return t(key.scopes.includes('trade:read') ? 'keyTradeRead' : 'keyTrade');
  return t('keyPermissions', { count: key.scopes.length });
}

function KeyLine({ apiKey }: { apiKey: ApiKeyRecord }) {
  const { t } = homeCopy.useCopy();
  const { api } = useSession();
  const today = utcToday();
  const { read } = useRead(
    (signal) => api.call(IDENTITY_DEVELOPER_KEYS_CALLS, { keyId: apiKey.id, limit: 1, from: today, to: today }, { signal }),
    [api, apiKey.id, today],
  );
  const calls = read.status === 'ready' ? read.data.total : 0;
  const when =
    calls > 0
      ? t('callsToday', { count: calls })
      : apiKey.lastUsedAt
        ? t('lastUsed', { date: shortDay(apiKey.lastUsedAt) })
        : t('neverUsed');
  return (
    <Row
      href={`/uc/safe/api-keys/${apiKey.id}`}
      lead={<Icon name="key" small />}
      name={apiKey.name}
      sub={`${mayDo(apiKey, t)} · ${when}`}
      trailing={
        calls > 0 ? (
          <StatusWord tone="done">{t('stateInUse')}</StatusWord>
        ) : apiKey.lastUsedAt ? (
          <StatusWord>{t('stateIdle')}</StatusWord>
        ) : (
          <StatusWord tone="waiting">{t('stateNotUsed')}</StatusWord>
        )
      }
      chevron
    />
  );
}

export function KeysPanel({ keys }: { keys: KeysRead }) {
  const { t } = homeCopy.useCopy();
  const signedOut = keys.kind === 'signed-out';
  return (
    <Panel
      surface="ledger"
      title={t('keysTitle')}
      headingId="dev-home-keys"
      action={
        <PanelLink plain href="/uc/safe/api-keys">
          {t('allKeys')}
        </PanelLink>
      }
    >
      {keys.kind === 'loading' ? (
        <Skel rows={SHOWN} label={t('loading')} />
      ) : keys.kind === 'failed' ? (
        <Fail name={t('keysUnread')} sub={t('keysUnreadSub')} />
      ) : keys.kind === 'signed-out' ? (
        <Note
          name={t('signInKeys')}
          sub={t('noKeysSub')}
          keys={
            <Key variant="grey" href={SIGN_IN}>
              {t('signIn')}
            </Key>
          }
        />
      ) : keys.live.length === 0 ? (
        <Note name={t('noKeys')} sub={t('noKeysSub')} />
      ) : (
        <Rows>
          {keys.live.slice(0, SHOWN).map((key) => (
            <li key={key.id}>
              <KeyLine apiKey={key} />
            </li>
          ))}
        </Rows>
      )}
      {signedOut ? null : (
        <OnlyOn on="desktop">
          <div>
            <PanelKeys>
              <Key variant="grey" href="/uc/safe/api-keys/new">
                <Icon name="plus" small />
                {t('createOne')}
              </Key>
            </PanelKeys>
          </div>
        </OnlyOn>
      )}
    </Panel>
  );
}

function PerKeyLimit() {
  const { t } = homeCopy.useCopy();
  const { api } = useSession();
  const { read } = useRead((signal) => readRateTiers(api, signal), [api, 'tiers']);
  if (read.status === 'loading') return <Skel rows={1} label={t('loading')} />;
  if (read.status === 'failed') return <Fail name={t('rateFailed')} sub={t('rateFailedSub')} />;
  const base = read.data.tiers.find((tier) => tier.id === 'base');
  return base ? (
    <Note name={t('ratePerKey', { count: base.refillPerMinute })} sub={t('ratePerKeySub')} />
  ) : (
    <Note name={t('rateUnset')} sub={t('ratePerKeySub')} />
  );
}

function KeyLimit({ apiKey }: { apiKey: ApiKeyRecord }) {
  const { t } = homeCopy.useCopy();
  const { api } = useSession();
  const { read } = useRead((signal) => readKeyUsage(api, apiKey.id, signal), [api, apiKey.id, 'usage']);
  if (read.status === 'loading') return <Skel rows={1} label={t('loading')} />;
  if (read.status === 'failed') return <Fail name={t('rateFailed')} sub={t('rateFailedSub')} />;
  if (read.data.state === 'none') return <PerKeyLimit />;
  const { burst, remaining } = read.data;
  const used = Math.max(0, burst - remaining);
  return (
    <div className="app-devrate">
      <TierProgress
        from={t('rateUsed', { name: apiKey.name })}
        to={<span className="app-num app-t2">{t('rateOf', { used, burst })}</span>}
        share={used / burst}
        label={t('rateMeter')}
      />
      <p className="app-label app-t3">
        {t('rateOver')}
        <span className="app-mono">edge.rate_limited</span>
        {t('rateOverEnd')}
      </p>
    </div>
  );
}

export function RatePanel({ keys }: { keys: KeysRead }) {
  const { t } = homeCopy.useCopy();
  const key = keys.kind === 'ready' ? keys.live[0] : undefined;
  return (
    <Panel title={t('rateTitle')} headingId="dev-home-rate">
      {keys.kind === 'loading' ? <Skel rows={1} label={t('loading')} /> : key ? <KeyLimit apiKey={key} /> : <PerKeyLimit />}
    </Panel>
  );
}

function Answering({ read }: { read: Read<unknown> }) {
  const { t } = homeCopy.useCopy();
  if (read.status === 'loading') return <StatusWord>{t('statusChecking')}</StatusWord>;
  return read.status === 'ready' ? (
    <StatusWord tone="done">{t('statusWorking')}</StatusWord>
  ) : (
    <StatusWord tone="waiting">{t('statusSilent')}</StatusWord>
  );
}

export function StatusPanel({ signedIn }: { signedIn: boolean }) {
  const { t } = homeCopy.useCopy();
  return (
    <Panel
      surface="ledger"
      title={t('statusTitle')}
      headingId="dev-home-status"
      action={
        <PanelLink plain href="/status">
          {t('statusOpen')}
        </PanelLink>
      }
    >
      <Rows>
        <li>
          <Row size="one" href="/developers/status" name={t('statusRest')} trailing={<RestState />} />
        </li>
        <li>
          <Row size="one" href="/developers/status" name={t('statusStreams')} trailing={<StreamState />} />
        </li>
        <li>
          <Row
            size="one"
            href="/developers/sandbox"
            name={t('statusSandbox')}
            trailing={signedIn ? <SandboxState /> : <StatusWord>{t('statusNeedsAccount')}</StatusWord>}
          />
        </li>
      </Rows>
    </Panel>
  );
}

function RestState() {
  const { t: live } = liveCopy.useCopy();
  const { api } = useSession();
  const { read } = useRead((signal) => readServerClock(api, { signal }), [api, 'rest']);
  const { read: feed } = useRead((signal) => readStatusFeed(api, signal), [api, 'feed']);
  const said = feed.status === 'ready' ? feed.data.components.find((one) => one.component === 'api') : undefined;
  return said && said.state !== 'unknown' ? (
    <StatusWord tone="waiting">{live(`state_${said.state}` as const)}</StatusWord>
  ) : (
    <Answering read={read} />
  );
}

function StreamState() {
  const { read } = useRead((signal) => readStreamTiming(signal), ['streams']);
  return <Answering read={read} />;
}

function SandboxState() {
  const { api } = useSession();
  const { read } = useRead((signal) => readSandboxes(api, signal), [api, 'sandbox']);
  return <Answering read={read} />;
}
