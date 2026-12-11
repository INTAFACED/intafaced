/*
 * The Activity screen's own pieces in the APP design system (packages/ui/src/app): the scope it sits in, its one
 * designed message, its kind tabs, an amount cell and its two-column frame. Built only from the system's parts and
 * their app- classes; the words and the testids the journeys read stay exactly as they were.
 */
import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, Key, Note, Seg, Switch, type IconName } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';

const InApp = createContext(false);

/** The APP scope once: a part drawn inside the Activity screen reuses its scope, one drawn elsewhere brings its own. */
export function AppFrame({ children }: { children: ReactNode }) {
  const inside = useContext(InApp);
  if (inside) return <>{children}</>;
  return (
    <InApp.Provider value={true}>
      <AppScope>{children}</AppScope>
    </InApp.Provider>
  );
}

const DISC: Record<'empty' | 'error' | 'refused', IconName> = { empty: 'clock', error: 'alert', refused: 'lock' };

/**
 * The page's one designed message where the rows would be: empty, failed or refused. It keeps the state-block marks
 * (data-slot, data-kind) the journeys read, at most one key, and a reference for a refusal.
 */
export function StateNote({
  kind,
  testId,
  title,
  body,
  code,
  action,
  onRetry,
  retryLabel,
  lead = false,
}: {
  kind: 'empty' | 'error' | 'refused';
  testId?: string;
  title: ReactNode;
  body?: ReactNode;
  code?: string;
  action?: { label: string; href: string };
  onRetry?: () => void;
  retryLabel?: string;
  /** the way forward of an empty screen: the page's one next step, so its key is the lime key */
  lead?: boolean;
}) {
  const key = action ? (
    lead ? (
      <Key variant="lime" href={action.href}>
        {action.label}
      </Key>
    ) : (
      <Key variant="grey" href={action.href}>
        {action.label}
      </Key>
    )
  ) : onRetry ? (
    <Key variant="grey" onClick={onRetry}>
      {retryLabel}
    </Key>
  ) : undefined;
  const sub =
    body !== undefined || code ? (
      <>
        {body}
        {code ? (
          <>
            {body !== undefined ? ' ' : null}
            <span className="app-t3">{code}</span>
          </>
        ) : null}
      </>
    ) : undefined;
  return (
    <div data-slot="state-block" data-kind={kind} data-testid={testId} role={kind === 'error' ? 'alert' : undefined}>
      <Note center tight disc={DISC[kind]} name={title} sub={sub} keys={key} />
    </div>
  );
}

/** The kinds of activity as tabs: the system's segments, one chosen. */
export function ChipTabs<Id extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: readonly { value: Id; label: string }[];
  value: Id;
  onChange: (next: Id) => void;
  label: string;
}) {
  return (
    <Seg inPage options={items.map((item) => ({ id: item.value, label: item.label }))} chosen={value} onChoose={onChange} label={label} />
  );
}

/** A chip-sized key that removes the coin filter: it shows the coin and is named for what it does. */
export function RemoveFilter({ children, label, onRemove }: { children: ReactNode; label: string; onRemove: () => void }) {
  return (
    <Key variant="quiet" aria-label={label} onClick={onRemove}>
      {children}
      <Icon name="close" small />
    </Key>
  );
}

/** An amount as a row's figure: money in reads as a gain, a hidden balance as dots. */
export function AmountText({
  value,
  hidden,
  gain = false,
  direction,
}: {
  value: string;
  hidden: boolean;
  gain?: boolean;
  direction?: 'in' | 'out';
}) {
  return (
    <span data-slot="amount" data-direction={direction} className={gain ? 'app-num app-mask app-gain' : 'app-num app-mask'}>
      {hidden ? '••••' : value}
    </span>
  );
}

/** A switch with its words, read by its name: pressing the words flips it too. */
export function TickLine({ checked, onChange, children }: { checked: boolean; onChange: (next: boolean) => void; children: string }) {
  return (
    <label className="app-tickrow app-acttick">
      <span>{children}</span>
      <Switch checked={checked} onChange={onChange} label={children} />
    </label>
  );
}

const SideSlot = createContext<HTMLElement | null>(null);

/**
 * The list's panel on the left (8 of 12 on a laptop) and its side panels on the right (4 of 12; under the list on a
 * phone). The panel and its head stay put while what is under them changes, so a field being typed in keeps its focus;
 * what goes beside the list is handed to <Side>.
 */
export function ActivityFrame({ title, head, children }: { title: string; head?: ReactNode; children: ReactNode }) {
  const [side, setSide] = useState<HTMLDivElement | null>(null);
  return (
    <div className="app-grid">
      <div className="app-c8">
        <section className="app-panel">
          <div className="app-panel__head">
            <h2 className="app-head">{title}</h2>
          </div>
          {head}
          <SideSlot.Provider value={side}>{children}</SideSlot.Provider>
        </section>
      </div>
      <div className="app-c4 app-stack app-stack--col app-actside" ref={setSide} />
    </div>
  );
}

/** What goes beside the list: statements and exports, the tax effect. */
export function Side({ children }: { children: ReactNode }) {
  const at = useContext(SideSlot);
  return at ? createPortal(children, at) : null;
}

/** A side panel: its head and what it holds. */
export function SidePanel({ title, label, children }: { title: ReactNode; label?: string; children: ReactNode }) {
  return (
    <section className="app-panel" aria-label={label}>
      <div className="app-panel__head">
        <h2 className="app-head">{title}</h2>
      </div>
      {children}
    </section>
  );
}

/** The list's figures and words at a row's start, as the system's table draws them. */
export function KindMark({ icon }: { icon: IconName }) {
  return (
    <span className="app-row__lead" aria-hidden="true">
      <Icon name={icon} small />
    </span>
  );
}
