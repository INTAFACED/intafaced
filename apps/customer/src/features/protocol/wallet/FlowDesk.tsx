import type { ReactNode } from 'react';
import { Icon, Pane, Skel, Stats, Workspace, type Stat } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/wallet.css';
import { walletCopy } from './copy';

export type FlowSteps = { labels: readonly string[]; current: number };
export type FlowState = { loading?: boolean; refused?: ReactNode; missing?: ReactNode };

function FlowStrip({ labels, current }: FlowSteps) {
  const { t } = walletCopy.useCopy();
  return (
    <ol className="wl-steps" aria-label={t('flow_steps')}>
      {labels.map((label, index) => {
        const done = index < current;
        const now = index === current;
        return (
          <li key={label} data-step={done ? 'done' : now ? 'now' : 'next'} aria-current={now ? 'step' : undefined}>
            <span className="wl-step-mark" aria-hidden="true">
              {done ? <Icon name="check" small /> : index + 1}
            </span>
            <span>
              {label}
              {done || now ? <span className="app-sr"> {t(done ? 'flow_done' : 'flow_now')}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function FlowDesk({
  title,
  description,
  back,
  section,
  steps,
  stats,
  state = {},
  side,
  sideLabel,
  testId,
  children,
}: {
  title: string;
  description?: ReactNode;
  back?: ReactNode;
  section?: ReactNode;
  steps?: FlowSteps;
  stats?: readonly Stat[];
  state?: FlowState;
  side?: ReactNode;
  sideLabel: string;
  testId: string;
  children?: ReactNode;
}) {
  const { t } = walletCopy.useCopy();
  const refused = state.refused !== undefined;
  const ready = !refused && !state.loading;
  const loading = t('flow_loading', { title });
  return (
    <Workspace label={title} side={refused ? undefined : side} sideLabel={sideLabel} testId={testId}>
      <Pane level={1} title={title} sub={description} tools={back} testId={`${testId}-head`}>
        {section}
        {steps && ready ? <FlowStrip {...steps} /> : null}
        {stats && ready ? <Stats items={stats} label={title} /> : null}
      </Pane>
      {refused ? <Pane testId={`${testId}-refused`}>{state.refused}</Pane> : null}
      {ready && state.missing !== undefined ? (
        <Pane tone="warn" testId={`${testId}-missing`}>
          {state.missing}
        </Pane>
      ) : null}
      {state.loading ? (
        <Pane fill>
          <p className="app-sr" role="status">
            {loading}
          </p>
          <Skel rows={5} label={loading} />
        </Pane>
      ) : null}
      {ready ? children : null}
    </Workspace>
  );
}
