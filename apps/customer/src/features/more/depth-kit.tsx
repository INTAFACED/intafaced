import { Text } from '@intafaced/ui/lit';
import type { ReactNode } from 'react';
import './depth.css';

export type DepthState = 'ready' | 'blocked' | 'info' | 'paper';

export function StatusPill({ state, children }: { state: DepthState; children: ReactNode }) {
  return <span className={`depth-pill depth-pill--${state}`}>{children}</span>;
}

export type JourneyStep = {
  id: string;
  title: ReactNode;
  body: ReactNode;
  state: DepthState;
  stateLabel: ReactNode;
  reason?: ReactNode;
  action?: ReactNode;
};

export function Journey({ steps, label }: { steps: readonly JourneyStep[]; label: string }) {
  return (
    <ol className="depth-steps" aria-label={label}>
      {steps.map((step, index) => (
        <li key={step.id} className={`depth-step depth-step--${step.state}`}>
          <span className="depth-step-index" aria-hidden="true">
            {index + 1}
          </span>
          <div className="lt-stack">
            <div className="depth-step-head">
              <Text as="h3" variant="label">
                {step.title}
              </Text>
              <StatusPill state={step.state}>{step.stateLabel}</StatusPill>
            </div>
            <p>{step.body}</p>
            {step.reason ? <p className="lt-muted">{step.reason}</p> : null}
            {step.action ? <div className="depth-step-action">{step.action}</div> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function StatRow({ items }: { items: readonly { label: ReactNode; value: ReactNode; note?: ReactNode }[] }) {
  return (
    <dl className="depth-stats">
      {items.map((item, index) => (
        <div key={index}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
          {item.note ? (
            <Text as="small" variant="label">
              {item.note}
            </Text>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

export function DisabledAction({ label, reason }: { label: ReactNode; reason: ReactNode }) {
  return (
    <div className="depth-disabled">
      <button type="button" className="lt-button lt-button-primary" disabled aria-disabled="true">
        {label}
      </button>
      <p className="lt-muted" role="note">
        {reason}
      </p>
    </div>
  );
}
