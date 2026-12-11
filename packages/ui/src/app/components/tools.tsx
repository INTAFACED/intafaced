import type { ReactNode } from 'react';
import { Icon, type IconName } from './icon.js';

/** A tools page's frame: one column on a phone, twelve on a laptop. Its children take `span` through `Column`. */
export function ToolsPage({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="app-tools" aria-label={label}>
      {children}
    </div>
  );
}

export type Span = 3 | 4 | 6 | 8 | 9 | 12 | 'centre';

/** A laptop column of panels that ends at its content; on a phone it is the page's one column. */
export function Column({ span = 12, children }: { span?: Span; children: ReactNode }) {
  return (
    <div className="app-tools__col" data-span={span}>
      {children}
    </div>
  );
}

/** The laptop page head: the page's title, one line on what it holds, and an as-of line at the end. A phone's title is the bar's. */
export function PageHead({ title, line, asOf }: { title: ReactNode; line?: ReactNode; asOf?: ReactNode }) {
  return (
    <div className="app-pagehead">
      <h1 className="app-title">{title}</h1>
      {line !== undefined && <span className="app-label app-t2">{line}</span>}
      {asOf !== undefined && <span className="app-label app-t3">{asOf}</span>}
    </div>
  );
}

/** A page's one notice: what is late or off, said once at the top, with at most one way on. */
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

/** A hero that is a word, not a figure: Status's "Everything is working". */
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

/** One thing's identity at the top of its panel: an agent, an API key. */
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

/** A day's mark on an uptime strip: up, part of it down, an incident, or no reading at all. */
export type UptimeMark = 'up' | 'part' | 'down' | 'none';
export type UptimeDay = { key: string; mark: UptimeMark; title: string; state?: string };

/** One component's uptime: its name and state, one bar a day, and the strip's two ends. A phone shows the last 60 days. */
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
}) {
  return (
    <li className="app-uptrow" data-testid={testId} data-state={dataState}>
      <div className="app-uptrow__top">
        <span className="app-uptrow__name">{name}</span>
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
                <span className="app-only-laptop">{from}</span>
                <span className="app-only-phone">{fromPhone}</span>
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

/** An incident's updates, newest first: the word, when, and what was said. */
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

/** A code sample, monospace, with an optional head (a language's chips, a copy key) above it. */
export function CodeBlock({ code, head, label }: { code: string; head?: ReactNode; label?: string }) {
  return (
    <>
      {head !== undefined && <div className="app-codehead">{head}</div>}
      <pre className="app-code" aria-label={label}>
        <code>{code}</code>
      </pre>
    </>
  );
}

export type ContentsGroup = { title: string; items: readonly { href: string; label: ReactNode; note?: ReactNode; current?: boolean }[] };

/** A page's contents: a list on a phone; `rail` makes it a sticky rail on a laptop and hides it on a phone. */
export function Contents({ groups, label, rail = false }: { groups: readonly ContentsGroup[]; label: string; rail?: boolean }) {
  return (
    <nav className={rail ? 'app-contents app-contents--rail' : 'app-contents'} aria-label={label}>
      {groups.map((g) => (
        <div key={g.title}>
          <div className="app-contents__group">{g.title}</div>
          <ul>
            {g.items.map((i) => (
              <li key={i.href}>
                <a href={i.href} aria-current={i.current ? 'location' : undefined}>
                  {i.label}
                  {i.note !== undefined && <span className="app-contents__note">{i.note}</span>}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Progress from one tier to the next: grey, since a tier is not a gain. `share` is 0 to 1; null draws an empty track. */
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

export type CostLine = { key: string; name: ReactNode; sub?: ReactNode } & (
  { cells: readonly [ReactNode, ReactNode] } | { whole: ReactNode }
);

/** What a trade costs: each fee its own line with two columns (maker, taker), or one value across both. */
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

/** A worked example under a cost table, sunk like a field. */
export function Example({ children }: { children: ReactNode }) {
  return <p className="app-example">{children}</p>;
}

/** A whole-app state (a link that doesn't work, the beta updating, not found): its mark, title, one line, one key, a way on. */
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

/** Monospace words inside a state card: an address, a link's name. */
export function Mono({ children }: { children: ReactNode }) {
  return <span className="app-statecard__mono">{children}</span>;
}
