import { useId, type ReactNode } from 'react';
import { Button } from '../../shared/ui';
import './bank-depth.css';

export function DisabledAction({
  label,
  reason,
  variant = 'secondary',
}: {
  label: ReactNode;
  reason: ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  const id = useId();
  return (
    <div className="bd-disabled">
      <Button variant={variant} disabled aria-describedby={id}>
        {label}
      </Button>
      <p id={id} className="lt-muted">
        {reason}
      </p>
    </div>
  );
}

export function DisabledActions({
  labels,
  reason,
  variant = 'secondary',
}: {
  labels: ReactNode[];
  reason: ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  const id = useId();
  return (
    <div className="bd-disabled">
      <div className="lt-actions">
        {labels.map((label, index) => (
          <Button key={index} variant={variant} disabled aria-describedby={id}>
            {label}
          </Button>
        ))}
      </div>
      <p id={id} className="lt-muted">
        {reason}
      </p>
    </div>
  );
}

export function DepthPanel({ title, lead, children, id }: { title: ReactNode; lead?: ReactNode; children: ReactNode; id?: string }) {
  const heading = useId();
  return (
    <section className="bd-panel" aria-labelledby={heading} id={id}>
      <h3 id={heading}>{title}</h3>
      {lead && <p className="lt-muted">{lead}</p>}
      {children}
    </section>
  );
}

export function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="bd-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
