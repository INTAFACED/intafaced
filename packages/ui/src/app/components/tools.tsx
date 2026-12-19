import type { CSSProperties, ReactNode } from 'react';
import { OnlyOn } from '../../product.js';
import { Icon, type IconName } from './icon.js';

export function ToolsPage({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="app-tools" aria-label={label}>
      {children}
    </div>
  );
}

export type Span = 3 | 4 | 6 | 8 | 9 | 12 | 'centre';

export function Column({ span = 12, children }: { span?: Span; children: ReactNode }) {
  return (
    <div className="app-tools__col" data-span={span}>
      {children}
    </div>
  );
}

export function Notice({
  icon = 'alert',
  name,
  sub,
  action,
  role = 'status',
}: {
  icon?: IconName;
  name: ReactNode;
  sub?: ReactNode;
  action?: ReactNode;
  role?: 'status' | 'alert';
}) {
  return (
    <div className="app-notice" role={role}>
      <span className="app-notice__lead">
        <Icon name={icon} small />
      </span>
      <div className="app-notice__main">
        <div className="app-notice__name">{name}</div>
        {sub !== undefined && <div className="app-notice__sub">{sub}</div>}
      </div>
      {action}
    </div>
  );
}

export function BigState({ icon, title }: { icon: IconName; title: ReactNode }) {
  return (
    <div className="app-bigstate">
      <span className="app-bigstate__ring">
        <Icon name={icon} />
      </span>
      <span className="app-title">{title}</span>
    </div>
  );
}

export function Ident({ icon, name, sub }: { icon: IconName; name: ReactNode; sub?: ReactNode }) {
  return (
    <div className="app-ident">
      <span className="app-ident__disc">
        <Icon name={icon} />
      </span>
      <div className="app-ident__main">
        <h2 className="app-ident__name">{name}</h2>
        {sub !== undefined && <span className="app-ident__sub">{sub}</span>}
      </div>
    </div>
  );
}

export type UptimeMark = 'up' | 'part' | 'down' | 'none';
export type UptimeDay = { key: string; mark: UptimeMark; title: string; state?: string };

export function UptimeRow({
  name,
  state,
  sub,
  days,
  label,
  from,
  fromPhone,
  to,
  summary,
  testId,
  stripTestId,
  dataState,
  onPress,
  pressLabel,
}: {
  name: ReactNode;
  state: ReactNode;
  sub?: ReactNode;
  days: readonly UptimeDay[];
  label: string;
  from: ReactNode;
  fromPhone?: ReactNode;
  to: ReactNode;
  summary?: ReactNode;
  testId?: string;
  stripTestId?: string;
  dataState?: string;
  onPress?: () => void;
  pressLabel?: string;
}) {
  return (
    <li className="app-uptrow" data-testid={testId} data-state={dataState}>
      <div className="app-uptrow__top">
        <strong className="app-uptrow__name">
          {onPress ? (
            <button type="button" className="app-row__press" aria-haspopup="dialog" aria-label={pressLabel} onClick={onPress}>
              {name}
            </button>
          ) : (
            name
          )}
        </strong>
        {state}
      </div>
      {sub !== undefined && <span className="app-uptrow__sub">{sub}</span>}
      {days.length > 0 && (
        <>
          <ol className="app-upt" aria-label={label} data-testid={stripTestId}>
            {days.map((d) => (
              <li key={d.key} data-mark={d.mark} data-state={d.state ?? d.mark} title={d.title} />
            ))}
          </ol>
          <div className="app-uptrow__foot">
            {fromPhone === undefined ? (
              <span>{from}</span>
            ) : (
              <>
                <OnlyOn on="desktop">
                  <span>{from}</span>
                </OnlyOn>
                <OnlyOn on="phone">
                  <span>{fromPhone}</span>
                </OnlyOn>
              </>
            )}
            {summary !== undefined && <span className="app-num">{summary}</span>}
            <span>{to}</span>
          </div>
        </>
      )}
    </li>
  );
}

export function UptimeRows({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul className="app-rows" aria-label={label}>
      {children}
    </ul>
  );
}

export function Timeline({
  items,
  testId,
}: {
  items: readonly { key: string; word: ReactNode; when: ReactNode; body?: ReactNode }[];
  testId?: string;
}) {
  return (
    <ol className="app-tl" data-testid={testId}>
      {items.map((i) => (
        <li key={i.key}>
          <div className="app-tl__word">
            {i.word} <span className="app-tl__when">{i.when}</span>
          </div>
          {i.body !== undefined && <p className="app-tl__body">{i.body}</p>}
        </li>
      ))}
    </ol>
  );
}

export function CodeBlock({ code, head, label, short = false }: { code: string; head?: ReactNode; label?: string; short?: boolean }) {
  return (
    <>
      {head !== undefined && <div className="app-codehead">{head}</div>}
      <pre
        className={short ? 'app-code app-code--short' : 'app-code'}
        aria-label={label}
        role={short ? 'region' : undefined}
        tabIndex={short ? 0 : undefined}
      >
        <code translate="no">{code}</code>
      </pre>
    </>
  );
}

export type ContentsGroup = {
  title: string;
  items: readonly { href: string; label: ReactNode; note?: ReactNode; current?: boolean }[];
};

export function Contents({
  groups,
  label,
  rail = false,
  foot,
}: {
  groups: readonly ContentsGroup[];
  label: string;
  rail?: boolean;
  foot?: ReactNode;
}) {
  return (
    <nav className={rail ? 'app-panel app-contents app-contents--rail' : 'app-contents'} aria-label={label}>
      {groups.map((g) => (
        <div key={g.title}>
          <div className="app-contents__group">{g.title}</div>
          <ul>
            {g.items.map((i) => (
              <li key={i.href}>
                <a href={i.href} aria-current={i.current ? 'location' : undefined}>
                  {i.label}
                  {i.note !== undefined && <span className="app-contents__note"> {i.note}</span>}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {foot !== undefined && <p className="app-contents__foot">{foot}</p>}
    </nav>
  );
}

export function TierProgress({ from, to, share, label }: { from: ReactNode; to: ReactNode; share: number | null; label: string }) {
  const pct = share === null ? 0 : Math.round(Math.min(1, Math.max(0, share)) * 1000) / 10;
  return (
    <div className="app-progress">
      <div className="app-progress__ends">
        <span>{from}</span>
        <span>{to}</span>
      </div>
      <div
        className="app-progress__track"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share === null ? undefined : pct}
      >
        {share !== null && <span style={{ inlineSize: `${pct}%` }} />}
      </div>
    </div>
  );
}

export function DayBars({ shares, label }: { shares: readonly number[]; label: string }) {
  return (
    <div className="app-daybars" role="img" aria-label={label}>
      {shares.map((share, i) => (
        <i key={i} style={{ blockSize: `${Math.round(Math.min(1, Math.max(0, share)) * 1000) / 10}%` }} />
      ))}
    </div>
  );
}

function zeroAt(pct: number): CSSProperties & { '--app-zero': string } {
  return { '--app-zero': `${pct}%` };
}

export function GainBars({ values, label }: { values: readonly number[]; label: string }) {
  const up = Math.max(0, ...values);
  const down = -Math.min(0, ...values);
  const span = up + down || 1;
  const zero = Math.round((up / span) * 1000) / 10;
  return (
    <div className="app-gainbars" role="img" aria-label={label} style={zeroAt(zero)}>
      {values.map((v, i) => (
        <b key={i}>
          <i
            className={v < 0 ? 'app-down' : 'app-gain'}
            style={{ blockSize: `${v === 0 ? 0 : Math.max(2, Math.round((Math.abs(v) / span) * 1000) / 10)}%` }}
          />
        </b>
      ))}
    </div>
  );
}

export type CostLine = { key: string; name: ReactNode; sub?: ReactNode } & (
  { cells: readonly [ReactNode, ReactNode] } | { whole: ReactNode }
);

export function CostLines({
  heads,
  lines,
  label,
}: {
  heads: readonly [ReactNode, ReactNode, ReactNode];
  lines: readonly CostLine[];
  label: string;
}) {
  return (
    <div className="app-cost" role="table" aria-label={label}>
      <div role="row" className="app-cost__row">
        <span className="app-cost__h" role="columnheader">
          {heads[0]}
        </span>
        <span className="app-cost__h app-cost__r" role="columnheader">
          {heads[1]}
        </span>
        <span className="app-cost__h app-cost__r" role="columnheader">
          {heads[2]}
        </span>
      </div>
      {lines.map((l) => (
        <div key={l.key} role="row" className="app-cost__row">
          <span role="rowheader" className="app-cost__name">
            <span>{l.name}</span>
            {l.sub !== undefined && <span className="app-cost__sub">{l.sub}</span>}
          </span>
          {'whole' in l ? (
            <span role="cell" className="app-cost__r app-cost__span">
              {l.whole}
            </span>
          ) : (
            <>
              <span role="cell" className="app-cost__r">
                {l.cells[0]}
              </span>
              <span role="cell" className="app-cost__r">
                {l.cells[1]}
              </span>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

export function Example({ children }: { children: ReactNode }) {
  return <p className="app-example">{children}</p>;
}

export function StateCard({
  icon,
  title,
  line,
  detail,
  keys,
  titleId,
}: {
  icon: IconName;
  title: ReactNode;
  line: ReactNode;
  detail?: ReactNode;
  keys?: ReactNode;
  titleId?: string;
}) {
  return (
    <div className="app-statecard">
      <span className="app-receipt__mark">
        <Icon name={icon} />
      </span>
      <h1 className="app-title" id={titleId}>
        {title}
      </h1>
      <p className="app-statecard__line">{line}</p>
      {detail}
      {keys !== undefined && <div className="app-statecard__keys">{keys}</div>}
    </div>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return <span className="app-statecard__mono">{children}</span>;
}
