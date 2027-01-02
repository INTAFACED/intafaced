/** One page of the manual, or the list of them: the same words in the sheet over a room and at an address of their own. */
import { Fragment, type JSX, type ReactNode } from 'react';
import { manualHref } from '../base/manual.ts';
import { lineSaid } from '../speech/app/jsx.ts';
import { PAGES, pageOf } from './index.ts';
import { PARTS, type Block, type Page } from './kinds.ts';
import './manual.css';

/** `to`: another page, without leaving where they are. */
export type To = (id: string) => void;
const MARK = /\*\*(.+?)\*\*|`(.+?)`|\[\[(.+?)\]\]|\[(.+?)\]\(([\w-]+)\)/g;

/** A plain click stays here; with a key held, or the other button, the browser does what it always does. */
function Way({ id, to, children, className }: { id: string; to: To; children: ReactNode; className?: string }): JSX.Element {
  return (
    <a
      href={manualHref(id)}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        e.preventDefault();
        to(id);
      }}
    >
      {children}
    </a>
  );
}
/** A line with its bold names, its lines for Search and its ways on, said in the chosen language. */
export function Words({ of: written, to }: { of: string; to: To }): JSX.Element {
  const of = lineSaid(written);
  const out: ReactNode[] = [];
  let last = 0;
  for (const hit of of.matchAll(MARK)) {
    out.push(of.slice(last, hit.index));
    last = hit.index + hit[0].length;
    const [, name, line, cap, words, id] = hit;
    out.push(
      name ? (
        // A short name on a screen stays on one line, except in a narrow column (manual.css).
        <b className={name.length < 24 ? 'mn-one' : undefined}>{name.replace('\u2060', '')}</b>
      ) : line ? (
        <code>{line}</code>
      ) : cap ? (
        <kbd>{cap}</kbd>
      ) : (
        <Way {...{ id: id!, to }}>{words}</Way>
      ),
    );
  }
  out.push(of.slice(last));
  return (
    <>
      {out.map((one, i) => (
        <Fragment key={i}>{one}</Fragment>
      ))}
    </>
  );
}
function Drawn({ of, to }: { of: Block; to: To }): JSX.Element {
  const say = (words: string): JSX.Element => <Words of={words} to={to} />;
  if (typeof of === 'string') return <p>{say(of)}</p>;
  if ('steps' in of)
    return (
      <ol>
        {of.steps.map((one) => (
          <li key={one}>{say(one)}</li>
        ))}
      </ol>
    );
  if ('facts' in of)
    return (
      <ul className="mn-facts">
        {of.facts.map(([name, words]) => (
          <li key={name}>
            <strong>{say(name)}</strong> {say(words)}
          </li>
        ))}
      </ul>
    );
  if ('ways' in of)
    return (
      <dl>
        {of.ways.map(([where, what]) => (
          <div key={where}>
            <dt>{say(where)}</dt>
            <dd>{say(what)}</dd>
          </div>
        ))}
      </dl>
    );
  const [head, ...rows] = of.table;
  return (
    <table>
      <thead>
        <tr>
          {head.map((one) => (
            <th key={one} scope="col">
              {one}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.join()}>
            {row.map((one, i) =>
              i ? (
                <td key={i}>{say(one)}</td>
              ) : (
                <th key={i} scope="row">
                  {say(one)}
                </th>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function List({ to, on }: { to: To; on?: string }): JSX.Element {
  return (
    <nav className="mn-list" aria-label="All pages">
      {PARTS.map((part) => {
        const there = PAGES.filter((one) => one.part === part);
        return there.length ? (
          <section key={part}>
            <h2>{part}</h2>
            {there.map(({ id, title }) => (
              <Way key={id} id={id} to={to} className={id === on ? 'on' : ''}>
                {title}
              </Way>
            ))}
          </section>
        ) : null;
      })}
    </nav>
  );
}

/** `act`: what the page's button does. Left out, it has none. */
export function Article({ page, to, act }: { page: Page; to: To; act?: ReactNode }): JSX.Element {
  return (
    <article>
      <h1 tabIndex={-1}>{page.title}</h1>
      <p className="mn-opens">{page.opens}</p>
      {act}
      {page.parts.map(({ title, has }) => (
        <section key={title}>
          <h2>{title}</h2>
          {has.map((one, i) => (
            <Drawn key={i} of={one} to={to} />
          ))}
        </section>
      ))}
      <nav className="mn-next" aria-label="Read next">
        <h2>Read next</h2>
        {page.next.map((id) => {
          const one = pageOf(id);
          return one ? (
            <Way key={id} id={id} to={to}>
              {one.title}
            </Way>
          ) : null;
        })}
      </nav>
    </article>
  );
}
