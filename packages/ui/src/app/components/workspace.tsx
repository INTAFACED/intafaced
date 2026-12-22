import { useId, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { stepFocus } from '../../components/step-focus.js';
import { Icon } from './icon.js';

/**
 * External: The desktop app's one room layout (project-state decision PR #5070): panes that touch, parted by hairlines,
 * filling the window under the bar, with a side pane the person can close. The phone never draws these.
 */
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
  /** The whole room scrolls as one page, for reading and long forms. Without it each pane scrolls by itself. */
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

/** External: Panes beside each other, parted by a hairline. `cols` is a grid template, such as "2fr 1fr". */
export function PaneRow({ cols, fill = false, children }: { cols: string; fill?: boolean; children: ReactNode }) {
  return (
    <div className="ws-row" data-fill={fill || undefined} style={{ '--ws-cols': cols } as CSSProperties}>
      {children}
    </div>
  );
}

/** External: Panes under each other in one column of a PaneRow. */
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
  /** Takes the height that is left and scrolls inside. */
  fill?: boolean;
  /** Content touches the pane's edges: a table or a list. */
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
      aria-label={title === undefined ? label : undefined}
      aria-labelledby={title === undefined ? undefined : heading}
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

/** External: The views of one pane, or the rooms of one area when each tab has an address. */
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
            <button key={tab.id} type="button" aria-pressed={tab.id === value} onClick={() => onChange?.(tab.id)} data-testid={tab.testId}>
              {inside(tab)}
            </button>
          ))}
        </div>
      )}
      {tools !== undefined && <div className="ws-tools">{tools}</div>}
    </div>
  );
}

export type Trend = 'gain' | 'loss' | undefined;
export type Stat = { key?: string; label: ReactNode; value: ReactNode; sub?: ReactNode; trend?: Trend; testId?: string };

/** External: Figures side by side. The first can be the room's one big figure. */
export function Stats({ items, lead = false, label }: { items: readonly Stat[]; lead?: boolean; label?: string }) {
  return (
    <dl className="ws-stats" data-lead={lead || undefined} aria-label={label}>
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
  /** `total` closes a sum, `part` belongs to the line above it. */
  kind?: 'total' | 'part';
  href?: string;
  testId?: string;
};

/** External: A statement: what each figure is, and the figure. */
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

/** External: How one total is divided, as words, figures and one bar. `share` is each part's fraction, for drawing only. */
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

/** External: Nothing here yet: one plain line, and the one thing to do about it. */
export function PaneEmpty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="ws-empty">
      <p>{children}</p>
      {action}
    </div>
  );
}
