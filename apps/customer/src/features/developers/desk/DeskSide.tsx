import { useState, type ReactNode } from 'react';
import { AUTH_ERROR_CATALOGUE, type AuthErrorEntry } from '@intafaced/contracts/auth-errors';
import { API_VERSION_HEADER, LATEST_API_VERSION } from '@intafaced/contracts/api-versions';
import { TRADE_ERROR_CATALOGUE, type TradeErrorEntry } from '@intafaced/contracts/trade-errors';
import { ChipGroup, Key, Pairs, Pane, PaneEmpty, Shares, Skel, StatusWord, type Pair } from '@intafaced/ui/app';
import { NO_FIGURE } from '../../../shared/money';
import { readUpcomingChanges } from '../../../shared/notify-reads';
import { readServerClock } from '../../../shared/server-clock';
import { readKeyUsage } from '../../account';
import { useSession } from '../../session';
import { readSigningPolicy } from '../developers-signing';
import { liveCopy } from '../developers-live-copy';
import {
  NEVER_ON_A_KEY,
  PRODUCTS,
  permissionTable,
  routeLine,
  scopesOf,
  STREAM_REFERENCE,
  streamName,
  type RestRoute,
} from '../developers-reference';
import { pingView, policyView, readStreamPolicy, readStreamTiming } from '../developers-streams';
import { docsCopy } from '../developers-docs-copy';
import { errorClassCopy, categoryKey, severityKey } from '../errors/error-class-copy';
import { authErrorsCopy, causeKey as authCause, fixKey as authFix } from '../errors/auth-errors-copy';
import { tradeErrorsCopy, causeKey as tradeCause, fixKey as tradeFix } from '../errors/trade-errors-copy';
import { orderSample, SAMPLE_LANGUAGES, type SampleLanguage } from '../order-sample';
import { readRateTiers } from '../rate-limits/rate-limits-api';
import { shortDay } from '../home-format';
import { useRead } from '../use-read';
import { CopyKey, liveOf, useDeskHash, useLiveKeys } from './DevDesk';
import { deskCopy } from './desk-copy';
import { answersOf, callCost, curlOf, isWrite, routeByName, scopeRoutes, sideRoute, SIGNATURE_ERRORS, type Answer } from './desk-model';

const NEVER: readonly string[] = NEVER_ON_A_KEY;
const SCOPES: readonly string[] = [...permissionTable().map((row) => row.scope), ...NEVER];

const origin = () => globalThis.window?.location?.origin ?? '';

function Method({ method }: { method: string }) {
  return (
    <span className="dev-method" data-method={method}>
      {method}
    </span>
  );
}

function Code({ code, label }: { code: string; label: string }) {
  return (
    <pre className="dev-code" aria-label={label} tabIndex={0}>
      <code translate="no">{code}</code>
    </pre>
  );
}

function AnswerList({ answers, scopes }: { answers: readonly Answer[]; scopes: string }) {
  const { t } = deskCopy.useCopy();
  const meaning = (entry: Answer) =>
    entry.kind === 'signed-out'
      ? t('meaningSignedOut')
      : entry.kind === 'scope'
        ? t('meaningScope', { scopes })
        : entry.kind === 'rate'
          ? t('meaningRate')
          : t('meaningRefusal');
  return (
    <ul className="dev-answers">
      {answers.map((entry) => (
        <li key={`${entry.status} ${entry.code ?? ''}`} data-status={entry.status}>
          <b className="app-num">{entry.status}</b>
          <code>{entry.code}</code>
          <span>{meaning(entry)}</span>
        </li>
      ))}
    </ul>
  );
}

function RouteInspector({ route, head }: { route: RestRoute; head?: ReactNode }) {
  const { t } = deskCopy.useCopy();
  const curl = curlOf(route, origin());
  const scopes = scopesOf(route);
  const answers = answersOf(route);
  const errors = answers.filter((answer) => answer.kind !== 'success');
  const pairs: Pair[] = [
    {
      key: 'who',
      label: t('who'),
      value: route.access === 'public' ? t('whoPublic') : route.access === 'private' ? t('whoKey') : t('whoInternal'),
    },
    { key: 'scope', label: t('permission'), value: scopes.length ? <code>{scopes.join(' + ')}</code> : t('scopeNone') },
    { key: 'cost', label: t('cost'), value: t('costValue', { count: callCost }) },
    {
      key: 'signed',
      label: t('signed'),
      value: route.access !== 'private' ? t('signedNo') : isWrite(route) ? t('signedYes') : t('signedWhenTrade'),
    },
  ];
  return (
    <>
      <Pane
        title={t('request')}
        sub={head}
        tools={<CopyKey value={curl} label={t('copyRequest', { route: routeLine(route) })} />}
        testId="developers-desk-request"
      >
        <p className="dev-route">
          <Method method={route.method} />
          <code>{route.path}</code>
        </p>
        <p className="dev-route__about">
          <code>{route.name}</code> · {route.summary}
          {route.onlyWithFuturesMatching ? <> · {t('onlyWithMatching')}</> : null}
        </p>
        <Pairs items={pairs} />
        <Code code={curl} label={t('requestCode', { route: routeLine(route) })} />
        <p className="dev-note">{route.access === 'private' ? t('curlNoteKey') : t('curlNote')}</p>
      </Pane>
      <Pane title={t('response')}>
        <ul className="dev-answers">
          <li data-status="200">
            <b className="app-num">200</b>
            <code>{t('okCode')}</code>
            <span>{t('okBody')}</span>
          </li>
        </ul>
      </Pane>
      <Pane title={t('errors')} count={errors.length + (route.access === 'private' && isWrite(route) ? SIGNATURE_ERRORS.length : 0)}>
        <AnswerList answers={errors} scopes={scopes.join(' + ')} />
        {route.access === 'private' && isWrite(route) ? (
          <>
            <p className="dev-note">{t('signatureErrors')}</p>
            <ul className="dev-answers">
              {SIGNATURE_ERRORS.map((entry) => (
                <li key={entry.anchor} data-status={entry.status}>
                  <b className="app-num">{entry.status}</b>
                  <code>{entry.code}</code>
                  <span>{entry.intafacedCode}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <p className="dev-side__links">
          <a href="/developers/errors">{t('allTradeErrors')}</a>
          <a href="/developers/errors/auth">{t('allAuthErrors')}</a>
        </p>
      </Pane>
    </>
  );
}

function ScopeInspector({ scope }: { scope: string }) {
  const { t } = deskCopy.useCopy();
  const routes = scopeRoutes(scope);
  const never = NEVER.includes(scope);
  const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
    .map((method) => ({ method, count: routes.filter((route) => route.method === method).length }))
    .filter((row) => row.count > 0);
  return (
    <>
      <Pane
        title={<code>{scope}</code>}
        count={t('routeCount', { count: routes.length })}
        tools={<CopyKey value={scope} label={t('copyScope', { scope })} />}
      >
        <p className="dev-route__about">{never ? t('scopeNever') : scope === 'trade:write' ? t('scopeWrite') : t('scopeRead')}</p>
        <Pairs
          items={[
            ...methods.map((row) => ({ key: row.method, label: <Method method={row.method} />, value: row.count })),
            { key: 'refusal', label: t('scopeWithout'), value: <code>403 scope.denied</code>, kind: 'total' as const },
          ]}
        />
      </Pane>
      {routes.length ? (
        <Pane title={t('byProduct')}>
          <Shares
            label={t('byProduct')}
            parts={PRODUCTS.map((product) => {
              const count = routes.filter((route) => route.product === product).length;
              return { key: product, label: t(`product_${product}` as const), value: count, share: count / routes.length };
            })}
          />
        </Pane>
      ) : null}
      <Pane title={t('scopeOnKey')}>
        <p className="dev-route__about">{never ? t('scopeNeverOnKey') : t('scopeOnKeyBody')}</p>
        {never ? null : (
          <Key variant="grey" href="/uc/safe/api-keys/new">
            {t('createKey')}
          </Key>
        )}
      </Pane>
    </>
  );
}

function TradeErrorInspector({ entry }: { entry: TradeErrorEntry }) {
  const { t } = deskCopy.useCopy();
  const { t: words } = tradeErrorsCopy.useCopy();
  const { t: cls } = errorClassCopy.useCopy();
  return (
    <Pane
      title={<code>{entry.intafacedCode}</code>}
      tools={<CopyKey value={entry.intafacedCode} label={t('copyCode', { code: entry.intafacedCode })} />}
    >
      <Pairs
        items={[
          { key: 'status', label: t('httpStatus'), value: entry.status },
          { key: 'code', label: t('bodyCode'), value: <code>{entry.code}</code> },
          { key: 'severity', label: cls('colSeverity'), value: cls(severityKey(entry.severity)) },
          { key: 'category', label: cls('colCategory'), value: cls(categoryKey(entry.category)) },
        ]}
      />
      <h3 className="dev-side__sub">{words('colCause')}</h3>
      <p className="dev-route__about">{words(tradeCause(entry.cause))}</p>
      <h3 className="dev-side__sub">{words('colFix')}</h3>
      <p className="dev-route__about">{words(tradeFix(entry.cause))}</p>
    </Pane>
  );
}

function AuthErrorInspector({ entry }: { entry: AuthErrorEntry }) {
  const { t } = deskCopy.useCopy();
  const { t: words } = authErrorsCopy.useCopy();
  const { t: cls } = errorClassCopy.useCopy();
  return (
    <Pane title={<code>{entry.code}</code>} tools={<CopyKey value={entry.code} label={t('copyCode', { code: entry.code })} />}>
      <Pairs
        items={[
          { key: 'status', label: t('httpStatus'), value: entry.status },
          { key: 'detail', label: words('colDetail'), value: entry.intafacedCode ? <code>{entry.intafacedCode}</code> : words('noDetail') },
          { key: 'severity', label: cls('colSeverity'), value: cls(severityKey(entry.severity)) },
          { key: 'category', label: cls('colCategory'), value: cls(categoryKey(entry.category)) },
          { key: 'by', label: t('answeredBy'), value: entry.answeredBy === 'trade' ? t('answeredTrade') : t('answeredEdge') },
        ]}
      />
      <h3 className="dev-side__sub">{words('colCause')}</h3>
      <p className="dev-route__about">{words(authCause(entry.cause))}</p>
      <h3 className="dev-side__sub">{words('colFix')}</h3>
      <p className="dev-route__about">{words(authFix(entry.cause))}</p>
    </Pane>
  );
}

function SigningInspector() {
  const { t } = deskCopy.useCopy();
  const { t: docs } = docsCopy.useCopy();
  const { t: live } = liveCopy.useCopy();
  const { api } = useSession();
  const { read, reload } = useRead((signal) => readSigningPolicy(api, signal), [api]);
  const keyErrors = AUTH_ERROR_CATALOGUE.filter((entry) => entry.category === 'signature' || entry.category === 'authentication');
  return (
    <>
      <Pane title={t('signedRequest')}>
        {read.status === 'loading' ? (
          <Skel rows={4} label={live('loading')} />
        ) : read.status === 'failed' ? (
          <PaneEmpty
            action={
              <Key variant="grey" onPress={reload}>
                {live('tryAgain')}
              </Key>
            }
          >
            {t('policyUnread')}
          </PaneEmpty>
        ) : (
          <>
            <Pairs
              items={[
                { key: 'auth', label: 'Authorization', value: <code>Bearer $INTAFACED_API_KEY</code> },
                { key: 'version', label: API_VERSION_HEADER, value: <code>{LATEST_API_VERSION}</code> },
                { key: 'ts', label: read.data.headers.timestamp, value: docs('authHeaderTimestamp') },
                { key: 'nonce', label: read.data.headers.nonce, value: docs('authHeaderNonce') },
                { key: 'sig', label: read.data.headers.signature, value: docs('authHeaderSignature') },
                {
                  key: 'window',
                  label: t('window'),
                  value: read.data.windowSeconds === null ? t('windowUnset') : t('windowSeconds', { count: read.data.windowSeconds }),
                  kind: 'total' as const,
                },
              ]}
            />
            <h3 className="dev-side__sub">
              {t('canonical')}
              <CopyKey value={read.data.vector.canonical} label={t('copyCanonical')} />
            </h3>
            <Code code={read.data.vector.canonical} label={t('canonical')} />
          </>
        )}
      </Pane>
      <Pane title={t('errors')} count={keyErrors.length}>
        <ul className="dev-answers">
          {keyErrors.map((entry) => (
            <li key={entry.anchor} data-status={entry.status}>
              <b className="app-num">{entry.status}</b>
              <code>{entry.code}</code>
              <span>{entry.intafacedCode}</span>
            </li>
          ))}
        </ul>
        <p className="dev-side__links">
          <a href="/developers/errors/auth">{t('allAuthErrors')}</a>
        </p>
      </Pane>
    </>
  );
}

export function OrderSample({ head }: { head?: ReactNode }) {
  const { t } = deskCopy.useCopy();
  const [language, setLanguage] = useState<SampleLanguage>('curl');
  const code = orderSample(language, origin());
  const prepare = routeByName('venuePrepare');
  const submit = routeByName('venueSubmit');
  const errors = [...(prepare ? answersOf(prepare) : []), ...(submit ? answersOf(submit) : [])].filter(
    (answer, index, all) => answer.kind !== 'success' && all.findIndex((other) => other.code === answer.code) === index,
  );
  return (
    <>
      <Pane title={t('sampleTitle')} sub={head} tools={<CopyKey value={code} label={t('sampleCopy')} />} testId="developers-desk-sample">
        <ChipGroup
          label={t('sampleLanguage')}
          chosen={language}
          onChoose={setLanguage}
          options={SAMPLE_LANGUAGES.map((id) => ({ id, label: t(`sample_${id}` as const) }))}
        />
        <Code code={code} label={t('sampleTitle')} />
        <p className="dev-route">
          {[prepare, submit].map((route) =>
            route ? (
              <a key={route.name} href={`/developers/reference#${route.name}`}>
                <Method method={route.method} />
                <code>{route.path}</code>
              </a>
            ) : null,
          )}
        </p>
      </Pane>
      <Pane title={t('errors')} count={errors.length}>
        <AnswerList answers={errors} scopes="trade:write" />
        <p className="dev-side__links">
          <a href="/developers/idempotency">{t('idempotencyLink')}</a>
          <a href="/developers/errors/auth">{t('allAuthErrors')}</a>
        </p>
      </Pane>
    </>
  );
}

function ProbeInspector({ withTime = true }: { withTime?: boolean }) {
  const { t } = deskCopy.useCopy();
  const { t: live } = liveCopy.useCopy();
  const { api } = useSession();
  const [round, setRound] = useState(0);
  const clock = useRead((signal) => readServerClock(api, { signal }), [api, 'probe', round]);
  const timing = useRead((signal) => readStreamTiming(signal), ['streams', round]);
  const policy = useRead((signal) => readStreamPolicy(signal), ['policy', round]);
  const ping = pingView(timing.read);
  const perIp = policyView(policy.read);
  const time = fetchTime();
  return (
    <>
      <Pane
        title={t('probeTitle')}
        tools={
          <Key variant="grey" onPress={() => setRound((count) => count + 1)}>
            {t('probeAgain')}
          </Key>
        }
      >
        <Pairs
          items={[
            {
              key: 'rest',
              label: t('probeRest'),
              value:
                clock.read.status === 'loading' ? (
                  <StatusWord>{t('checking')}</StatusWord>
                ) : clock.read.status === 'failed' ? (
                  <StatusWord tone="waiting">{t('silent')}</StatusWord>
                ) : (
                  <StatusWord tone="done">{t('answered')}</StatusWord>
                ),
            },
            {
              key: 'rtt',
              label: t('probeRoundTrip'),
              value: clock.read.status === 'ready' ? t('ms', { count: clock.read.data.roundTripMs }) : NO_FIGURE,
            },
            {
              key: 'offset',
              label: t('probeOffset'),
              value: clock.read.status === 'ready' ? t('ms', { count: clock.read.data.offsetMs }) : NO_FIGURE,
            },
            {
              key: 'ping',
              label: t('probePing'),
              value:
                ping.kind === 'set'
                  ? t('seconds', { count: ping.seconds })
                  : ping.kind === 'unset'
                    ? t('notSet')
                    : ping.kind === 'loading'
                      ? t('checking')
                      : t('silent'),
            },
            {
              key: 'cap',
              label: t('probeCap'),
              value:
                perIp.kind === 'published'
                  ? perIp.perIp.maxConnections === null
                    ? t('notSet')
                    : perIp.perIp.maxConnections
                  : perIp.kind === 'unpublished'
                    ? t('notPublished')
                    : perIp.kind === 'loading'
                      ? t('checking')
                      : t('silent'),
            },
          ]}
        />
        <p className="dev-note">{t('probeNote')}</p>
      </Pane>
      {time && withTime ? <RouteInspector route={time} head={live('statusTitle')} /> : null}
    </>
  );
}

const fetchTime = () => routeByName('fetchTime');

function StreamsInspector() {
  const { t } = deskCopy.useCopy();
  return (
    <Pane title={t('streamsTitle')} count={STREAM_REFERENCE.length}>
      <ul className="dev-answers dev-answers--streams">
        {STREAM_REFERENCE.map((stream) => (
          <li key={`${stream.door}:${stream.channel}`} data-private={stream.private || undefined}>
            <b>{stream.door}</b>
            <code>{streamName(stream)}</code>
            <span>
              {t(`product_${stream.product}` as const)} · {stream.private ? t('streamOwn') : t('streamPublic')}
            </span>
          </li>
        ))}
      </ul>
    </Pane>
  );
}

function UpcomingInspector() {
  const { t } = deskCopy.useCopy();
  const { t: live, requestedLocale } = liveCopy.useCopy();
  const { api } = useSession();
  const { read, reload } = useRead((signal) => readUpcomingChanges(api, requestedLocale, signal), [api, requestedLocale]);
  return (
    <>
      <Pane title={live('upcomingTitle')} count={read.status === 'ready' ? read.data.upcoming.length : undefined}>
        {read.status === 'loading' ? (
          <Skel rows={3} label={live('loading')} />
        ) : read.status === 'failed' ? (
          <PaneEmpty
            action={
              <Key variant="grey" onPress={reload}>
                {live('tryAgain')}
              </Key>
            }
          >
            {live('loadFailed')}
          </PaneEmpty>
        ) : read.data.upcoming.length === 0 ? (
          <PaneEmpty>{t('upcomingNone')}</PaneEmpty>
        ) : (
          <ul className="dev-list">
            {read.data.upcoming.map((entry) => (
              <li key={entry.id}>
                <span>{entry.title}</span>
                <small>
                  {entry.changelog ? live(`area_${entry.changelog.area}` as const) : live('areaNotSet')} ·{' '}
                  {live('releaseOn', { date: entry.changelog?.releaseOn ?? live('dateNotSet') })}
                </small>
              </li>
            ))}
          </ul>
        )}
      </Pane>
      <Pane title={t('retired')} count={read.status === 'ready' ? read.data.retired.length : undefined}>
        {read.status === 'ready' && read.data.retired.length ? (
          <ul className="dev-list">
            {read.data.retired.map((entry) => (
              <li key={`${entry.entryId}:${entry.endpoint}`}>
                <code>{entry.endpoint}</code>
                <small>{entry.releaseOn ? t('retiresOn', { date: shortDay(entry.releaseOn) }) : live('dateNotSet')}</small>
              </li>
            ))}
          </ul>
        ) : read.status === 'ready' ? (
          <PaneEmpty>{t('retiredNone')}</PaneEmpty>
        ) : null}
      </Pane>
    </>
  );
}

function BudgetLine({ id, name }: { id: string; name: string }) {
  const { t } = deskCopy.useCopy();
  const { api } = useSession();
  const { read } = useRead((signal) => readKeyUsage(api, id, signal), [api, id, 'usage']);
  if (read.status === 'loading') return <Skel rows={1} label={t('checking')} />;
  if (read.status === 'failed') return <p className="dev-budget">{t('budgetUnread', { name })}</p>;
  if (read.data.state === 'none') return <p className="dev-budget">{t('budgetUnused', { name })}</p>;
  const { remaining, burst, refused, refillPerMinute } = read.data;
  return (
    <div className="dev-budget">
      <p>
        <span>{name}</span>
        <b className="app-num">{t('budgetLeft', { remaining, burst })}</b>
      </p>
      <span
        className="dev-meter"
        role="meter"
        aria-label={t('budgetMeter', { name })}
        aria-valuemin={0}
        aria-valuemax={burst}
        aria-valuenow={remaining}
      >
        <i style={{ inlineSize: `${Math.round((remaining / burst) * 1000) / 10}%` }} />
      </span>
      <small>{t('budgetMore', { refill: refillPerMinute, refused })}</small>
    </div>
  );
}

function BudgetInspector() {
  const { t } = deskCopy.useCopy();
  const { api } = useSession();
  const { keys } = useLiveKeys();
  const tiers = useRead((signal) => readRateTiers(api, signal), [api, 'tiers']);
  const base = tiers.read.status === 'ready' ? tiers.read.data.tiers.find((tier) => tier.id === 'base') : undefined;
  const live = liveOf(keys);
  return (
    <>
      <Pane title={t('budgetTitle')} count={live.length || undefined}>
        {keys.kind === 'signed-out' ? (
          <PaneEmpty>{t('budgetSignedOut')}</PaneEmpty>
        ) : keys.kind === 'loading' ? (
          <Skel rows={2} label={t('checking')} />
        ) : keys.kind === 'failed' ? (
          <PaneEmpty>{t('keysUnread')}</PaneEmpty>
        ) : live.length === 0 ? (
          <PaneEmpty>{t('budgetNoKeys')}</PaneEmpty>
        ) : (
          live.map((key) => <BudgetLine key={key.id} id={key.id} name={key.name} />)
        )}
        <p className="dev-note">
          {base
            ? t('budgetBase', { burst: base.burst, refill: base.refillPerMinute })
            : tiers.read.status === 'ready'
              ? t('budgetBaseUnset')
              : null}
        </p>
      </Pane>
      <RouteInspector route={sideRoute('rate-limits')} />
    </>
  );
}

export function DeskSide({ at }: { at: string }) {
  const hash = useDeskHash();
  if (at === 'reference') return <RouteInspector route={routeByName(hash) ?? sideRoute(at)} />;
  if (at === 'permissions') return <ScopeInspector scope={SCOPES.includes(hash) ? hash : 'trade:read'} />;
  if (at === 'errors')
    return <TradeErrorInspector entry={TRADE_ERROR_CATALOGUE.find((entry) => entry.anchor === hash) ?? TRADE_ERROR_CATALOGUE[0]!} />;
  if (at === 'errors-auth')
    return <AuthErrorInspector entry={AUTH_ERROR_CATALOGUE.find((entry) => entry.anchor === hash) ?? AUTH_ERROR_CATALOGUE[0]!} />;
  if (at === 'authentication') return <SigningInspector />;
  if (at === 'quickstart' || at === 'idempotency') return <OrderSample />;
  if (at === 'status') return <ProbeInspector />;
  if (at === 'websocket')
    return (
      <>
        <StreamsInspector />
        <ProbeInspector withTime={false} />
      </>
    );
  if (at === 'changelog' || at === 'upcoming') return <UpcomingInspector />;
  if (at === 'rate-limits') return <BudgetInspector />;
  if (at === 'downloads') return <RouteInspector route={routeByName('fetchHistoryDatasets') ?? sideRoute(at)} />;
  return <RouteInspector route={sideRoute(at)} />;
}

export const NO_SIDE = new Set(['explorer', 'support', 'home']);
