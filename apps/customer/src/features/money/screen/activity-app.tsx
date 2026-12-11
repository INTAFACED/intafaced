import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, Key, Note, Seg, Switch, type IconName } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { useReveal } from '../../../shared/reveal';

const InApp = createContext(false);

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
  const reveal = useReveal<HTMLElement>(value, { onMount: true });
  return (
    <div ref={(strip) => reveal(strip?.querySelector<HTMLElement>('[aria-selected="true"]') ?? null)}>
      <Seg inPage options={items.map((item) => ({ id: item.value, label: item.label }))} chosen={value} onChoose={onChange} label={label} />
    </div>
  );
}

export function RemoveFilter({ children, label, onRemove }: { children: ReactNode; label: string; onRemove: () => void }) {
  return (
    <Key variant="quiet" aria-label={label} onClick={onRemove}>
      {children}
      <Icon name="close" small />
    </Key>
  );
}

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

export function TickLine({ checked, onChange, children }: { checked: boolean; onChange: (next: boolean) => void; children: string }) {
  return (
    <label className="app-tickrow app-acttick">
      <span>{children}</span>
      <Switch checked={checked} onChange={onChange} label={children} />
    </label>
  );
}

const SideSlot = createContext<HTMLElement | null>(null);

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

export function Side({ children }: { children: ReactNode }) {
  const at = useContext(SideSlot);
  return at ? createPortal(children, at) : null;
}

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

export function KindMark({ icon }: { icon: IconName }) {
  return (
    <span className="app-row__lead" aria-hidden="true">
      <Icon name={icon} small />
    </span>
  );
}
