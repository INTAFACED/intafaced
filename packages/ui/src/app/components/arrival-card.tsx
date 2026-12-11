import type { ReactNode } from 'react';

export type ArrivalStage = { label: string; state: 'done' | 'now' | 'next' };

/** Money on its way, in three named stages. */
export function ArrivalCard({
  label,
  title,
  sub,
  stages,
}: {
  label: string;
  title: ReactNode;
  sub?: ReactNode;
  stages: readonly [ArrivalStage, ArrivalStage, ArrivalStage];
}) {
  return (
    <section className="app-panel app-arrival" aria-label={label}>
      <span className="app-arrival__label">{label}</span>
      <h3 className="app-head">{title}</h3>
      {sub !== undefined && <span className="app-arrival__sub">{sub}</span>}
      <ol className="app-track">
        {stages.map((s) => (
          <li
            key={s.label}
            className={s.state === 'next' ? undefined : `app-track--${s.state}`}
            aria-current={s.state === 'now' ? 'step' : undefined}
          >
            {s.label}
          </li>
        ))}
      </ol>
    </section>
  );
}
