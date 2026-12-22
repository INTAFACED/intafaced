import { isValidElement, useId, type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { stepFocus } from '../../components/step-focus.js';
import { Icon } from './icon.js';

export function Workspace({
  children,
  side,
  sideLabel,
  closed = false,
  scroll = false,
  label,
  testId,
}: {
  children: ReactNode;
  side?: ReactNode;
  sideLabel?: string;
  closed?: boolean;
  scroll?: boolean;
  label?: string;
  testId?: string;
}) {
  const open = side !== undefined && !closed;
  return (
    <div className="ws" data-side={open || undefined} data-scroll={scroll || undefined} aria-label={label} data-testid={testId}>
      <div className="ws-main">{children}</div>
      {side !== undefined && (
        <aside className="ws-side" aria-label={sideLabel} hidden={closed}>
          {side}
        </aside>
      )}
    </div>
  );
}

export function PaneRow({ cols, fill = false, children }: { cols: string; fill?: boolean; children: ReactNode }) {
  const style: CSSProperties & { '--ws-cols': string } = { '--ws-cols': cols };
  return (
    <div className="ws-row" data-fill={fill || undefined} style={style}>
      {children}
    </div>
  );
}

export function PaneStack({ children }: { children: ReactNode }) {
  return <div className="ws-stack">{children}</div>;
}

export function Pane({
  title,
  level = 2,
  count,
  sub,
  tools,
  foot,
  children,
  fill = false,
  flush = false,
  tone,
  label,
  id,
  testId,
}: {
  title?: ReactNode;
  level?: 1 | 2 | 3;
  count?: ReactNode;
  sub?: ReactNode;
  tools?: ReactNode;
  foot?: ReactNode;
  children?: ReactNode;
  fill?: boolean;
  flush?: boolean;
  tone?: 'mark' | 'warn';
  label?: string;
  id?: string;
  testId?: string;
}) {
  const heading = useId();
  const Heading = `h${level}` as const;
  return (
    <section
      className="ws-pane"
      id={id}
      data-testid={testId}
      data-fill={fill || undefined}
      data-flush={flush || undefined}
      data-tone={tone}
      aria-label={label}
      aria-labelledby={title === undefined || label !== undefined ? undefined : heading}
    >
      {(title !== undefined || tools !== undefined) && (
        <header className="ws-head">
          {title !== undefined && (
            <Heading className={level === 1 ? 'app-title' : 'app-head'} id={heading}>
              {title}
              {count !== undefined && <small>{count}</small>}
            </Heading>
          )}
          {sub !== undefined && <span className="ws-sub">{sub}</span>}
          {tools !== undefined && <div className="ws-tools">{tools}</div>}
        </header>
      )}
      {children !== undefined && <div className="ws-body">{children}</div>}
      {foot !== undefined && <footer className="ws-foot">{foot}</footer>}
    </section>
  );
}

export type PaneTab<Id extends string> = { id: Id; label: ReactNode; count?: ReactNode; href?: string; testId?: string };

export function PaneTabs<Id extends string>({
  tabs,
  value,
  onChange,
  label,
  tools,
}: {
  tabs: readonly PaneTab<Id>[];
  value: Id;
  onChange?: (next: Id) => void;
  label: string;
  tools?: ReactNode;
}) {
  const step = (event: KeyboardEvent<HTMLElement>) => stepFocus(event, 'a, button', 'row');
  const inside = (tab: PaneTab<Id>) => (
    <>
      {tab.label}
      {tab.count !== undefined && <small>{tab.count}</small>}
    </>
  );
  return (
    <div className="ws-tabs">
      {tabs.some((tab) => tab.href !== undefined) ? (
        <nav aria-label={label} onKeyDown={step}>
          {tabs.map((tab) => (
            <a key={tab.id} href={tab.href} aria-current={tab.id === value ? 'page' : undefined} data-testid={tab.testId}>
              {inside(tab)}
            </a>
          ))}
        </nav>
      ) : (
        <div role="group" aria-label={label} onKeyDown={step}>
          {tabs.map((tab) => (
            <Press key={tab.id} aria-pressed={tab.id === value} onClick={() => onChange?.(tab.id)} data-testid={tab.testId}>
              {inside(tab)}
            </Press>
          ))}
        </div>
      )}
      {tools !== undefined && <div className="ws-tools">{tools}</div>}
    </div>
  );
}

export type Trend = 'gain' | 'loss' | undefined;
export type Stat = { key?: string; label: ReactNode; value: ReactNode; sub?: ReactNode; trend?: Trend; testId?: string };

const textLength = (node: ReactNode): number =>
  typeof node === 'string' || typeof node === 'number'
    ? String(node).length
    : Array.isArray(node)
      ? node.reduce((sum: number, part: ReactNode) => sum + textLength(part), 0)
      : isValidElement<{ children?: ReactNode }>(node)
        ? textLength(node.props.children)
        : 0;

export function Stats({ items, lead = false, label }: { items: readonly Stat[]; lead?: boolean; label?: string }) {
  const widest = (pick: (item: Stat) => ReactNode) => Math.max(0, ...items.map((item) => textLength(pick(item))));
  const style: CSSProperties & { '--ws-stat-min': string } = {
    '--ws-stat-min': `max(7.5rem, ${(widest((item) => item.label) * 0.41).toFixed(2)}rem, ${(widest((item) => item.value) * 0.55).toFixed(2)}rem)`,
  };
  return (
    <dl className="ws-stats" data-lead={lead || undefined} aria-label={label} style={style}>
      {items.map((item, index) => (
        <div key={item.key ?? index} data-testid={item.testId}>
          <dt>{item.label}</dt>
          <dd className="app-num" data-trend={item.trend}>
            {item.value}
          </dd>
          {item.sub !== undefined && <dd className="ws-sub">{item.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}

export type Pair = {
  key?: string;
  label: ReactNode;
  value: ReactNode;
  trend?: Trend;
  kind?: 'total' | 'part';
  href?: string;
  testId?: string;
};

export function Pairs({ items, label }: { items: readonly Pair[]; label?: string }) {
  return (
    <dl className="ws-pairs" aria-label={label}>
      {items.map((item, index) => (
        <div key={item.key ?? index} data-kind={item.kind} data-testid={item.testId}>
          <dt>
            {item.href === undefined ? (
              item.label
            ) : (
              <a href={item.href}>
                {item.label}
                <Icon name="chev" small />
              </a>
            )}
          </dt>
          <dd className="app-num" data-trend={item.trend}>
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export type SharePart = { key: string; label: ReactNode; value: ReactNode; note?: ReactNode; share: number; href?: string };

export function Shares({ parts, label }: { parts: readonly SharePart[]; label: string }) {
  const shown = parts.filter((part) => part.share > 0);
  return (
    <div className="ws-shares" role="group" aria-label={label}>
      <ul>
        {parts.map((part, index) => {
          const words = (
            <>
              <i data-part={index % 5} />
              <span>{part.label}</span>
              <b className="app-num">{part.value}</b>
              {part.note !== undefined && <small>{part.note}</small>}
            </>
          );
          return <li key={part.key}>{part.href === undefined ? words : <a href={part.href}>{words}</a>}</li>;
        })}
      </ul>
      {shown.length > 0 && (
        <div className="ws-sharebar" aria-hidden="true">
          {parts.map((part, index) =>
            part.share > 0 ? <i key={part.key} data-part={index % 5} style={{ flexGrow: Math.max(part.share, 0.004) }} /> : null,
          )}
        </div>
      )}
    </div>
  );
}

export function Press(props: Omit<ComponentProps<'button'>, 'type'>) {
  return <button type="button" {...props} className={props.className ? `app-barekey ${props.className}` : 'app-barekey'} />;
}

export function PaneEmpty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="ws-empty">
      <p>{children}</p>
      {action}
    </div>
  );
}
