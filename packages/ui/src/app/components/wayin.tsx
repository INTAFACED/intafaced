import type { ReactNode, Ref } from 'react';
import { Icon, type IconName } from './icon.js';

export function DeadEnd({
  title,
  icon = 'clock',
  children,
  keys,
  headingLevel = 2,
  headingRef,
}: {
  title: ReactNode;
  icon?: IconName;
  children?: ReactNode;
  keys?: ReactNode;
  headingLevel?: 1 | 2 | 3;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div className="app-deadend">
      <span className="app-deadend__mark" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <Heading className="app-title" ref={headingRef} tabIndex={headingRef === undefined ? undefined : -1}>
        {title}
      </Heading>
      {children}
      {keys !== undefined && <div className="app-keys">{keys}</div>}
    </div>
  );
}

export function CardNote({
  icon,
  name,
  sub,
  quiet = false,
  children,
}: {
  icon: IconName;
  name: ReactNode;
  sub?: ReactNode;
  quiet?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={quiet ? 'app-cardnote app-cardnote--quiet' : 'app-cardnote'}>
      <Icon name={icon} small />
      <div className="app-cardnote__main">
        <p className="app-cardnote__name">{name}</p>
        {sub !== undefined && <p className="app-cardnote__sub">{sub}</p>}
        {children}
      </div>
    </div>
  );
}

export function ShortAddress({ address, ...marks }: { address: string; 'data-embedded-address'?: boolean }) {
  return (
    <span {...marks} className="app-mono app-shortaddr">
      {address.slice(0, 6)}
      <span className="app-shortaddr__mid">{address.slice(6, -4)}</span>
      {address.slice(-4)}
    </span>
  );
}

export function DoneSoFar({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="app-box" aria-label={title}>
      <p className="app-sofar">{title}</p>
      {children}
    </section>
  );
}

export function HelpSearch({
  label,
  words,
  onType,
  onSearch,
  maxLength,
  note,
  testId,
}: {
  label: string;
  words: string;
  onType: (words: string) => void;
  onSearch: () => void;
  maxLength: number;
  note?: ReactNode;
  testId?: string;
}) {
  return (
    <form
      className="app-helphead__search"
      role="search"
      data-testid={testId}
      onSubmit={(event) => {
        event.preventDefault();
        onSearch();
      }}
    >
      <Icon name="search" small />
      <input
        aria-label={label}
        placeholder={label}
        maxLength={maxLength}
        autoComplete="off"
        enterKeyHint="search"
        value={words}
        onChange={(event) => onType(event.target.value)}
      />
      {note !== undefined && <span className="app-label app-t2">{note}</span>}
    </form>
  );
}
