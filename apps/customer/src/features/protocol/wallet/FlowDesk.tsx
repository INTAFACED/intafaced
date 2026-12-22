import type { ReactNode } from 'react';
import { Icon, Pane, Skel, Stats, Workspace, type Stat } from '@intafaced/ui/app';
import { RefusalBox, type RoomState } from '@intafaced/ui/lit/templates';
import '@intafaced/ui/app/rooms/wallet.css';
import { walletCopy } from './copy';

export type FlowSteps = { labels: readonly string[]; current: number };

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
            <span>{label}</span>
            {done || now ? <span className="app-sr">{t(done ? 'flow_done' : 'flow_now')}</span> : null}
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
  state,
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
  state: RoomState;
  side?: ReactNode;
  sideLabel: string;
  testId: string;
  children?: ReactNode;
}) {
  const { t } = walletCopy.useCopy();
  const ready = state.kind === 'ready';
  const loading = t('flow_loading', { title });
  return (
    <Workspace label={title} side={state.kind === 'refused' ? undefined : side} sideLabel={sideLabel} testId={testId}>
      <Pane level={1} title={title} sub={description} tools={back} testId={`${testId}-head`}>
        {section}
        {steps && ready ? <FlowStrip {...steps} /> : null}
        {stats && ready ? <Stats items={stats} label={title} /> : null}
      </Pane>
      {state.kind === 'refused' ? (
        <Pane testId={`${testId}-refused`}>
          <RefusalBox refusal={state.refusal} />
        </Pane>
      ) : null}
      {state.kind === 'ready' && state.partial ? (
        <Pane tone="warn" testId={`${testId}-missing`}>
          <RefusalBox refusal={state.partial.missing} />
        </Pane>
      ) : null}
      {state.kind === 'loading' ? (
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
