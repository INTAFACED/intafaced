import type { ReactNode } from 'react';
import '@intafaced/ui/app/rooms/leftover.css';
import { betaDropsLink } from '../../app/beta-links';

export type FactRow = { key: string; name: ReactNode; value: ReactNode; testId?: string };

export function Facts({ label, head, rows }: { label: string; head: readonly ReactNode[]; rows: readonly FactRow[] }) {
  return (
    <table className="app-table lf-facts" aria-label={label}>
      <thead>
        <tr>
          {head.map((cell, index) => (
            <th key={index} scope="col">
              {cell}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} data-testid={row.testId}>
            <th scope="row">{row.name}</th>
            <td>{row.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export type LinkItem = { href: string; name: ReactNode; sub?: ReactNode };

export const shownLinks = (links: readonly LinkItem[]) => links.filter((link) => !betaDropsLink(link.href));

export function LinkList({ links }: { links: readonly LinkItem[] }) {
  const shown = shownLinks(links);
  if (shown.length === 0) return null;
  return (
    <ul className="lf-links">
      {shown.map((link) => (
        <li key={link.href}>
          <a href={link.href}>
            <span className="lf-links__name">{link.name}</span>
            {link.sub !== undefined ? <span className="lf-links__sub">{link.sub}</span> : null}
          </a>
        </li>
      ))}
    </ul>
  );
}

export function Steps({ items }: { items: readonly ReactNode[] }) {
  return (
    <ol className="lf-recipe">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ol>
  );
}
