import { useState, type KeyboardEvent } from 'react';
import { Icon, IconKey, Key, Pane, StatusWord, Stats, type Stat } from '@intafaced/ui/app';
import { useSession } from '../../session';
import { num } from '../../../data/figures';
import { marketName } from '../../../data/market-name';
import { NO_FIGURE, formatAmount, parseAmount } from '../../../shared/money';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { Stamp } from '../../../shared/Stamp';
import { clockTime, dayIn } from '../../../shared/time';
import { agentsHomeCopy } from './agents-home-copy';
import { agentsDeskCopy } from './agents-desk-copy';
import { AppFailure, type Failed } from './app-parts';
import { activityItems } from './activity';
import { changeTone, shortAddress, useAgentNames } from './agent-words';
import { allowanceLeft, fleetFigures, pauseAgents, stateOf, templateIcon, type Fleet, type FleetAgent } from './fleet';

type Words = ReturnType<typeof agentsDeskCopy.useCopy>['t'];
const MASK = '••••';
const UNKNOWN = NO_FIGURE;
const revokeHref = (agent: Pick<FleetAgent, 'id'>) => `/agents/${encodeURIComponent(agent.id)}?page=Allowance`;
const agentHref = (agent: Pick<FleetAgent, 'id'>) => `/agents/${agent.id}`;

function When({ at }: { at: string }) {
  const { timeZone } = usePreferences();
  return dayIn(at, timeZone) === dayIn(new Date().toISOString(), timeZone) ? clockTime(Date.parse(at), timeZone) : <Stamp at={at} />;
}

const spentOf = (allowance: FleetAgent['allowance']) =>
  typeof allowance === 'string' ? null : formatAmount(parseAmount(allowance.amount) - parseAmount(allowance.left));

function spentShare(allowance: FleetAgent['allowance']): number | null {
  if (typeof allowance === 'string') return null;
  const whole = parseAmount(allowance.amount);
  if (whole <= 0n) return null;
  return Number(((whole - parseAmount(allowance.left)) * 1000n) / whole) / 1000;
}

function mayDo(t: Words, agent: FleetAgent): string {
  if (typeof agent.result === 'string' || agent.result.plan === null) return t('may_none');
  const markets = agent.result.markets.map(marketName).join(', ');
  return t(`may_${agent.result.plan.rules.kind}`, { markets });
}

function asksNow(t: Words, agent: FleetAgent): { text: string; tone: string } {
  if (typeof agent.result === 'string') return { text: agent.result === 'unread' ? UNKNOWN : t('nothing'), tone: 'app-t3' };
  const refused = agent.result.recent.find((event) => event.kind === 'refused');
  if (refused?.asked && refused.left)
    return { text: t('asked', { asked: num.exactPrice(refused.asked), left: num.exactPrice(refused.left) }), tone: 'ag-ask' };
  const waiting = agent.result.recent.find((event) => event.kind === 'order' && event.state === 'resting');
  if (waiting?.symbol) return { text: t('waiting', { what: marketName(waiting.symbol) }), tone: 'app-t2' };
  return { text: t('nothing'), tone: 'app-t3' };
}

function Meter({ share, label }: { share: number | null; label: string }) {
  if (share === null) return null;
  const used = Math.min(Math.max(share, 0), 1);
  return (
    <span className="ag-bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used * 100)}>
      <i style={{ inlineSize: `${used * 100}%` }} data-full={used >= 0.9 || undefined} />
    </span>
  );
}

export function EmptyFigures() {
  const home = agentsHomeCopy.useCopy();
  return (
    <Stats
      label={home.t('heroLabel')}
      items={[
        { key: 'agents', label: home.t('emptyLabel'), value: home.t('emptyTitle'), sub: home.t('emptyBody') },
        { key: 'never', label: home.t('neverDo'), value: home.t('neverDoValue') },
        { key: 'who', label: home.t('whoSets'), value: home.t('whoSetsValue') },
        { key: 'stop', label: home.t('howStop'), value: home.t('howStopValue') },
      ]}
    />
  );
}

export function DeskFigures({ fleet: { agents, refusedCalls } }: { fleet: Fleet }) {
  const { t } = agentsDeskCopy.useCopy();
  const home = agentsHomeCopy.useCopy();
  const { hideBalances } = usePreferences();
  const made = fleetFigures(agents);
  const left = allowanceLeft(agents);
  const count = (state: ReturnType<typeof stateOf>) => agents.filter((agent) => stateOf(agent) === state).length;
  const refused = made.refused === null || refusedCalls === null ? null : made.refused + refusedCalls;
  let spent: bigint | null = 0n;
  let granted = 0n;
  const assets = new Set<string>();
  for (const { allowance } of agents) {
    if (allowance === 'unread') spent = null;
    if (typeof allowance === 'string') continue;
    assets.add(allowance.asset);
    granted += parseAmount(allowance.amount);
    if (spent !== null) spent += parseAmount(allowance.amount) - parseAmount(allowance.left);
  }
  const oneAsset = assets.size === 1 ? [...assets][0]! : null;
  const money = (value: string | null, change = false) =>
    value === null ? UNKNOWN : hideBalances ? MASK : change ? num.moneyChange(value) : num.money(value);
  const trend = (value: string | null): Stat['trend'] =>
    value === null || hideBalances || !changeTone(value) ? undefined : value.startsWith('-') ? 'loss' : 'gain';
  const items: Stat[] = [
    {
      key: 'made',
      label: (
        <>
          {t('figMade')}
          <IconKey
            icon="eye"
            label={hideBalances ? home.t('show') : home.t('hide')}
            pressed={hideBalances}
            onPress={() => savePreferences({ hideBalances: !hideBalances })}
          />
        </>
      ),
      value: <span data-testid="agents-made">{money(made.week, true)}</span>,
      trend: trend(made.week),
      sub: (
        <span className={made.today === null || hideBalances ? undefined : changeTone(made.today)}>
          {t('figToday')} {money(made.today, true)}
        </span>
      ),
    },
    {
      key: 'agents',
      label: t('figAgents'),
      value: num.count(agents.length),
      sub: t('figAgentsSub', { running: num.count(count('running')), paused: num.count(count('paused')) }),
    },
    {
      key: 'left',
      label: oneAsset ? `${t('figAllowance')}, ${oneAsset}` : t('figAllowance'),
      value:
        left === null
          ? UNKNOWN
          : hideBalances
            ? MASK
            : left.length === 0
              ? home.t('noAllowance')
              : left
                  .map((total) => (oneAsset ? num.exactPrice(total.amount) : `${num.exactPrice(total.amount)} ${total.asset}`))
                  .join(' + '),
    },
    {
      key: 'spent',
      label: t('figSpent'),
      value: spent === null || !oneAsset ? UNKNOWN : hideBalances ? MASK : num.exactPrice(formatAmount(spent)),
      sub:
        spent !== null && oneAsset && granted > 0n && !hideBalances ? (
          <Meter share={Number((spent * 1000n) / granted) / 1000} label={t('figSpent')} />
        ) : undefined,
    },
    { key: 'orders', label: t('figOrders'), value: made.orders === null ? UNKNOWN : num.count(made.orders) },
    { key: 'refused', label: t('figRefused'), value: refused === null ? UNKNOWN : num.count(refused) },
  ];
  return <Stats lead items={items} label={home.t('heroLabel')} />;
}

export function FleetDesk({
  agents,
  chosen,
  onChoose,
  onChanged,
}: {
  agents: readonly FleetAgent[];
  chosen: string | null;
  onChoose: (id: string) => void;
  onChanged: () => void;
}) {
  const { t } = agentsDeskCopy.useCopy();
  const home = agentsHomeCopy.useCopy();
  const { hideBalances } = usePreferences();
  const nameOf = useAgentNames();
  const { api } = useSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  const money = (value: string | null) => (value === null ? UNKNOWN : hideBalances ? MASK : num.exactPrice(value));
  const change = (agent: FleetAgent, span: 'today' | 'week') => {
    const value = typeof agent.result === 'string' || stateOf(agent) === 'ready' ? null : agent.result[span].made;
    if (value === null) return <span className="app-t3">{UNKNOWN}</span>;
    return <span className={hideBalances ? undefined : changeTone(value)}>{hideBalances ? MASK : num.moneyChange(value)}</span>;
  };
  async function flip(agent: FleetAgent) {
    if (busy) return;
    setBusy(agent.id);
    setFailed(null);
    const answer = await pauseAgents(api, [agent], agent.status !== 'paused');
    setBusy(null);
    if (answer && !answer.ok) setFailed(answer);
    onChanged();
  }
  const pick = (event: KeyboardEvent<HTMLTableRowElement>, id: string) => {
    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    onChoose(id);
  };
  return (
    <>
      {failed ? <AppFailure result={failed} /> : null}
      <div className="ag-scroll">
        <table className="ag-table" aria-label={home.t('heroLabel')}>
          <thead>
            <tr>
              <th scope="col">{t('colAgent')}</th>
              <th scope="col" data-col="may">
                {t('colMayDo')}
              </th>
              <th scope="col" data-num="">
                {t('colAllowance')}
              </th>
              <th scope="col" data-num="" data-col="orders">
                {t('colOrders')}
              </th>
              <th scope="col" data-num="" data-col="today">
                {t('colToday')}
              </th>
              <th scope="col" data-num="" data-col="week">
                {t('colWeek')}
              </th>
              <th scope="col" data-col="last">
                {t('colLast')}
              </th>
              <th scope="col">{t('colAsks')}</th>
              <th scope="col" data-num="">
                {t('colControls')}
              </th>
            </tr>
          </thead>
          <tbody>
            {agents.map((agent) => {
              const name = nameOf(agent);
              const state = stateOf(agent);
              const last = typeof agent.result === 'string' ? null : (activityItems(home.t, agent, name, hideBalances)[0] ?? null);
              const asks = asksNow(t, agent);
              const allowance = typeof agent.allowance === 'string' ? null : agent.allowance;
              const account =
                typeof agent.result !== 'string' && agent.result.plan?.rules.kind === 'stop'
                  ? home.t('mainAccount')
                  : allowance
                    ? shortAddress(allowance.subAccount)
                    : agent.allowance === 'unread'
                      ? UNKNOWN
                      : home.t('noAccount');
              const paused = agent.status === 'paused';
              const off = agent.status !== null && agent.status !== 'active' && !paused;
              return (
                <tr
                  key={agent.id}
                  aria-selected={chosen === agent.id}
                  tabIndex={0}
                  aria-label={t('showOne', { name })}
                  onClick={() => onChoose(agent.id)}
                  onKeyDown={(event) => pick(event, agent.id)}
                >
                  <th scope="row">
                    <span className="ag-name">
                      <span className="ag-mark" aria-hidden="true">
                        <Icon name={templateIcon(agent.template)} small />
                      </span>
                      <span className="ag-two">
                        <a href={agentHref(agent)} onClick={(event) => event.stopPropagation()}>
                          {name}
                        </a>
                        <StatusWord tone={state === 'running' ? 'live' : 'plain'}>
                          <span data-testid="agent-status">{home.t(`state_${state}`)}</span>
                        </StatusWord>
                      </span>
                    </span>
                  </th>
                  <td data-col="may">
                    <span className="ag-two">
                      <span className="ag-clip">{mayDo(t, agent)}</span>
                      <small>{account}</small>
                    </span>
                  </td>
                  <td data-num="">
                    {allowance ? (
                      <span className="ag-two">
                        <span>
                          {money(allowance.left)} <small>{t('leftIn', { asset: allowance.asset })}</small>
                        </span>
                        <small>{t('spentOf', { spent: money(spentOf(agent.allowance)), amount: money(allowance.amount) })}</small>
                        {hideBalances ? null : <Meter share={spentShare(agent.allowance)} label={t('colSpent')} />}
                      </span>
                    ) : (
                      <span className="app-t3">{agent.allowance === 'unread' ? UNKNOWN : home.t('noAllowance')}</span>
                    )}
                  </td>
                  <td data-num="" data-col="orders">
                    {typeof agent.result === 'string' ? UNKNOWN : num.count(agent.result.today.orders)}
                  </td>
                  <td data-num="" data-col="today">
                    {change(agent, 'today')}
                  </td>
                  <td data-num="" data-col="week">
                    {change(agent, 'week')}
                  </td>
                  <td data-col="last">
                    {last ? (
                      <span className="ag-two">
                        <span className="ag-clip">{last.name}</span>
                        <small>
                          <When at={last.at} />
                        </small>
                      </span>
                    ) : (
                      <span className="app-t3">{agent.result === 'unread' ? UNKNOWN : t('nothing')}</span>
                    )}
                  </td>
                  <td>
                    <span className={`ag-clip ${asks.tone}`}>{asks.text}</span>
                  </td>
                  <td data-num="">
                    <span className="ag-controls">
                      <Key
                        variant="quiet"
                        aria-label={paused ? t('resumeOne', { name }) : t('pauseOne', { name })}
                        aria-disabled={busy !== null || off || agent.status === null || undefined}
                        onClick={(event) => {
                          event.stopPropagation();
                          void flip(agent);
                        }}
                      >
                        <Icon name={paused ? 'play' : 'pause'} small />
                        {paused ? t('resume') : t('pause')}
                      </Key>
                      {allowance && allowance.status === 'active' ? (
                        <a
                          className="ag-revoke"
                          href={revokeHref(agent)}
                          aria-label={t('revokeOne', { name })}
                          onClick={(event) => event.stopPropagation()}
                        >
                          {t('revoke')}
                        </a>
                      ) : null}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function ChosenAgent({ agent, onChanged }: { agent: FleetAgent; onChanged: () => void }) {
  const { t } = agentsDeskCopy.useCopy();
  const home = agentsHomeCopy.useCopy();
  const { hideBalances } = usePreferences();
  const nameOf = useAgentNames();
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Failed | null>(null);
  const name = nameOf(agent);
  const state = stateOf(agent);
  const allowance = typeof agent.allowance === 'string' ? null : agent.allowance;
  const result = typeof agent.result === 'string' ? null : agent.result;
  const paused = agent.status === 'paused';
  const off = agent.status !== null && agent.status !== 'active' && !paused;
  const log = activityItems(home.t, agent, name, hideBalances);
  const money = (value: string) => (hideBalances ? MASK : num.exactPrice(value));
  const stop = result?.plan?.rules.kind === 'stop';
  async function flip() {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    const answer = await pauseAgents(api, [agent], !paused);
    setBusy(false);
    if (answer && !answer.ok) setFailed(answer);
    onChanged();
  }
  const rights = [
    mayDo(t, agent),
    allowance
      ? t('upTo', { amount: money(allowance.amount), asset: allowance.asset, period: t(`period_${allowance.period}`) })
      : agent.allowance === 'unread'
        ? t('unread')
        : t('noAllowance'),
    stop ? t('onlyMain') : allowance ? t('onlyOn', { account: shortAddress(allowance.subAccount) }) : null,
    t('never'),
  ];
  return (
    <>
      <Pane
        title={name}
        sub={
          <StatusWord tone={state === 'running' ? 'live' : 'plain'}>
            <span>{home.t(`state_${state}`)}</span>
          </StatusWord>
        }
        tools={
          <a className="ag-link" href={agentHref(agent)}>
            {t('openAgent')}
            <Icon name="chev" small />
          </a>
        }
      >
        {failed ? <AppFailure result={failed} /> : null}
        <div className="ag-sidekeys">
          <Key variant="grey" aria-disabled={busy || off || agent.status === null || undefined} onClick={() => void flip()}>
            <Icon name={paused ? 'play' : 'pause'} small />
            {paused ? t('resumeOne', { name }) : t('pauseOne', { name })}
          </Key>
          {allowance && allowance.status === 'active' ? (
            <Key variant="grey" href={revokeHref(agent)}>
              <Icon name="ban" small />
              {t('revokeAllowance')}
            </Key>
          ) : null}
        </div>
      </Pane>
      <Pane title={t('rightsTitle')}>
        <ul className="ag-rights">
          {rights.map((line, index) =>
            line ? (
              <li key={index} data-never={index === 3 || undefined}>
                <Icon name={index === 3 ? 'ban' : 'check'} small />
                <span>{line}</span>
              </li>
            ) : null,
          )}
          {allowance ? (
            <li>
              <Icon name="clock" small />
              <span>
                {t('until')} <Stamp at={allowance.endsAt} />
              </span>
            </li>
          ) : null}
        </ul>
        {allowance ? (
          <div className="ag-allow">
            <div>
              <span>{t('colSpent')}</span>
              <b className="app-num">{t('spentOf', { spent: money(spentOf(agent.allowance) ?? '0'), amount: money(allowance.amount) })}</b>
            </div>
            {hideBalances ? null : <Meter share={spentShare(agent.allowance)} label={t('colSpent')} />}
            <div>
              <span>{home.t('allowanceLeft')}</span>
              <b className="app-num">
                {money(allowance.left)} {allowance.asset}
              </b>
            </div>
          </div>
        ) : null}
      </Pane>
      <Pane title={t('figuresTitle')}>
        <dl className="ag-pairs">
          <div>
            <dt>{t('figOrders')}</dt>
            <dd className="app-num">{result ? num.count(result.today.orders) : UNKNOWN}</dd>
          </div>
          <div>
            <dt>{t('figRefused')}</dt>
            <dd className="app-num">{result ? num.count(result.today.refused) : UNKNOWN}</dd>
          </div>
          <div>
            <dt>{t('colToday')}</dt>
            <dd className={`app-num ${result?.today.made && !hideBalances ? changeTone(result.today.made) : ''}`.trim()}>
              {result?.today.made ? (hideBalances ? MASK : num.moneyChange(result.today.made)) : UNKNOWN}
            </dd>
          </div>
          <div>
            <dt>{t('colWeek')}</dt>
            <dd className={`app-num ${result?.week.made && !hideBalances ? changeTone(result.week.made) : ''}`.trim()}>
              {result?.week.made ? (hideBalances ? MASK : num.moneyChange(result.week.made)) : UNKNOWN}
            </dd>
          </div>
        </dl>
      </Pane>
      <Pane title={t('logTitle')} count={log.length > 0 ? num.count(log.length) : undefined} flush>
        {log.length === 0 ? (
          <p className="ag-empty">{agent.result === 'unread' ? t('unread') : t('logEmpty')}</p>
        ) : (
          <ol className="ag-log" aria-label={t('logTitle')}>
            {log.slice(0, 12).map((item) => (
              <li key={item.id}>
                <span className="ag-mark" aria-hidden="true">
                  <Icon name={item.icon} small />
                </span>
                <span className="ag-two">
                  <span>{item.name}</span>
                  <small>
                    <When at={item.at} />
                    {item.more ? ` · ${item.more}` : null}
                  </small>
                </span>
                <span className={`app-num ${item.tone}`.trim()}>{item.value}</span>
              </li>
            ))}
          </ol>
        )}
      </Pane>
    </>
  );
}

export function AgentRights() {
  const { t } = agentsDeskCopy.useCopy();
  const lines: { key: string; text: string; never?: boolean }[] = [
    { key: 'draft', text: t('grant1') },
    { key: 'allowance', text: t('grant2') },
    { key: 'limits', text: t('grant3') },
    { key: 'stop', text: t('grant4') },
    { key: 'never', text: t('never'), never: true },
  ];
  return (
    <Pane title={t('rightsTitle')} sub={<span>{t('grantSub')}</span>}>
      <ul className="ag-rights">
        {lines.map((line) => (
          <li key={line.key} data-never={line.never || undefined}>
            <Icon name={line.never ? 'ban' : 'check'} small />
            <span>{line.text}</span>
          </li>
        ))}
      </ul>
    </Pane>
  );
}
