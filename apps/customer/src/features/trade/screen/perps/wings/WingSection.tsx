import type { ReactNode } from 'react';

export function WingSection({
  title,
  count,
  note,
  tools,
  area,
  grow = false,
  children,
}: {
  title: string;
  count?: number;
  note?: ReactNode;
  tools?: ReactNode;
  area?: string;
  grow?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="wg-section" data-area={area} data-grow={grow ? '' : undefined} aria-label={title}>
      <header className="wg-head">
        <h2 className="wg-title">
          {title}
          {count === undefined ? null : <span className="wg-count">{count}</span>}
        </h2>
        <span className="wg-note">{note}</span>
        {tools}
      </header>
      {children}
    </section>
  );
}

export const WingEmpty = ({ children }: { children: ReactNode }) => <p className="wg-empty">{children}</p>;

export function Figure({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="wg-figure">
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}
