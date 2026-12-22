import type { ReactNode } from 'react';
import type { OwnAgentCatalogue } from '@intafaced/contracts/agents-own';
import { Icon, Key, Pane, PaneRow, Workspace } from '@intafaced/ui/app';
import { num } from '../../../data/figures';
import { NO_FIGURE } from '../../../shared/money';
import { agentBuilderCopy } from '../agent-builder-copy';
import { agentGuardrailsCopy } from '../agent-guardrails-copy';
import { agentsDeskCopy } from './agents-desk-copy';
import { agentsHomeCopy } from './agents-home-copy';
import { AgentRights } from './AgentsDesk';
import { TRADING_TEMPLATES, templateIcon } from './fleet';
import '@intafaced/ui/app/rooms/agents.css';

type Template = OwnAgentCatalogue['templates'][number];
type Tool = OwnAgentCatalogue['tools'][number];

const order = (id: string) => (id === 'service-starter' ? 0 : id === 'blank' ? 2 : 1);

function offered(catalogue: OwnAgentCatalogue | null): Template[] {
  const listed = (catalogue?.templates ?? []).filter(
    (template) => template.id === 'service-starter' || template.id === 'blank' || template.id in TRADING_TEMPLATES,
  );
  const rows = listed.some((template) => template.id === 'blank') ? listed : [...listed, { id: 'blank', tools: [] }];
  return [...rows].sort((a, b) => order(a.id) - order(b.id));
}

function TemplateRow({
  template,
  tools,
  busy,
  onStart,
}: {
  template: Template;
  tools: readonly Tool[] | null;
  busy: boolean;
  onStart: (template: string) => void;
}) {
  const { t } = agentsDeskCopy.useCopy();
  const home = agentsHomeCopy.useCopy();
  const builder = agentBuilderCopy.useCopy();
  const guard = agentGuardrailsCopy.useCopy();
  const trading = TRADING_TEMPLATES[template.id];
  const name = trading
    ? home.t(`name_${trading.kind}`)
    : template.id === 'service-starter'
      ? home.t('templateStarter')
      : template.id === 'blank'
        ? t('blankName')
        : template.id;
  const about = trading
    ? home.t(`about_${trading.kind}`)
    : template.id === 'service-starter'
      ? home.t('templateStarterSub', { count: num.count(template.tools.length) })
      : t('blankAbout');
  const label =
    template.id === 'service-starter'
      ? builder.t('useServiceStarter')
      : template.id === 'blank'
        ? builder.t('startBlank')
        : home.t('makeDraft', { name });
  const known = template.tools.map((tool) => tools?.find((row) => row.name === tool) ?? null);
  const unknown = known.some((tool) => tool === null);
  const money = trading
    ? t('moneyAllowance')
    : unknown
      ? NO_FIGURE
      : known.some((tool) => tool?.movesMoney)
        ? t('moneyMoves')
        : t('moneyNone');
  const classes = [...new Set(known.flatMap((tool) => (tool?.dataClass ? [tool.dataClass] : [])))];
  const reads =
    template.tools.length === 0
      ? t('readsNothing')
      : unknown || classes.length === 0
        ? NO_FIGURE
        : classes.map((c) => guard.t(`class_${c}`)).join(', ');
  return (
    <tr data-plain="">
      <th scope="row">
        <span className="ag-name">
          <span className="ag-mark" aria-hidden="true">
            <Icon name={template.id === 'blank' ? 'plus' : templateIcon(template.id)} small />
          </span>
          <span className="ag-two">
            <span>{name}</span>
            <small>{about}</small>
          </span>
        </span>
      </th>
      <td>
        {template.tools.length === 0 ? (
          <span className="app-t3">{t('noTools')}</span>
        ) : (
          <span className="ag-codes">
            {template.tools.map((tool) => (
              <code key={tool} lang="zxx">
                {tool}
              </code>
            ))}
          </span>
        )}
      </td>
      <td>
        <span className="ag-money" data-moves={money === t('moneyMoves') || undefined}>
          <Icon name={money === t('moneyMoves') ? 'alert' : trading ? 'lock' : 'check'} small />
          {money}
        </span>
      </td>
      <td className="app-t2">{reads}</td>
      <td data-num="">
        <Key variant="line" aria-disabled={busy || undefined} onPress={() => (busy ? undefined : onStart(template.id))}>
          {label}
        </Key>
      </td>
    </tr>
  );
}

export function NewAgentDesk({
  catalogue,
  busy,
  onStart,
  notes,
  assistant,
}: {
  catalogue: OwnAgentCatalogue | null;
  busy: boolean;
  onStart: (template: string) => void;
  notes: ReactNode;
  assistant: ReactNode;
}) {
  const { t } = agentsDeskCopy.useCopy();
  const builder = agentBuilderCopy.useCopy();
  const rows = offered(catalogue);
  const starts = [
    { key: 'cap', label: t('startCap'), value: t('startCapValue') },
    { key: 'runs', label: t('startRuns'), value: t('startRunsValue') },
    { key: 'cost', label: t('startCost'), value: t('startCostValue') },
    { key: 'allowance', label: t('startAllowance'), value: t('startAllowanceValue') },
    { key: 'stop', label: t('startStop'), value: t('startStopValue') },
  ];
  return (
    <Workspace scroll label={builder.t('newAgent')} sideLabel={t('rightsTitle')} side={<AgentRights />}>
      <Pane level={1} title={builder.t('newAgent')} sub={<span>{builder.t('templatesIntro')}</span>} />
      <Pane title={builder.t('templatesTitle')} flush>
        <div className="ag-scroll">
          <table className="ag-table" aria-label={builder.t('templatesTitle')}>
            <thead>
              <tr>
                <th scope="col">{t('colTemplate')}</th>
                <th scope="col">{t('colTools')}</th>
                <th scope="col">{t('colMoney')}</th>
                <th scope="col">{t('colReads')}</th>
                <th scope="col" data-num="">
                  <span className="ag-hidden">{t('colMake')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((template) => (
                <TemplateRow key={template.id} template={template} tools={catalogue?.tools ?? null} busy={busy} onStart={onStart} />
              ))}
            </tbody>
          </table>
        </div>
        {notes}
      </Pane>
      <PaneRow cols="minmax(0,1.4fr) minmax(0,1fr)">
        <Pane flush label={builder.t('newAgent')}>
          <div className="ag-flow">{assistant}</div>
        </Pane>
        <Pane title={t('startTitle')}>
          <dl className="ag-pairs ag-pairs--one">
            {starts.map((line) => (
              <div key={line.key}>
                <dt>{line.label}</dt>
                <dd>{line.value}</dd>
              </div>
            ))}
          </dl>
        </Pane>
      </PaneRow>
    </Workspace>
  );
}

export function ConnectDesk({
  title,
  words,
  back,
  rights,
  children,
}: {
  title: string;
  words: string;
  back: string;
  rights: ReactNode;
  children: ReactNode;
}) {
  return (
    <Workspace scroll label={title} side={<div className="ag-flowside">{rights}</div>}>
      <Pane
        level={1}
        title={title}
        sub={<span>{words}</span>}
        tools={
          <a className="ag-link" href="/agents">
            {back}
          </a>
        }
      />
      <div className="ag-flow" data-testid="agent-connect">
        {children}
      </div>
    </Workspace>
  );
}
