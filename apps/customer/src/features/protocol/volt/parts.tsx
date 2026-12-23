import { useId, useRef, type HTMLAttributes, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { SectionTabs } from '@intafaced/ui/lit/templates';
import { uiCopy } from '../../../shared/ui-copy';
import { useModalDialog } from '../../../shared/modal-dialog';

export function Panel({
  title,
  actions,
  children,
  ...rest
}: Omit<HTMLAttributes<HTMLElement>, 'title'> & { title?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <section {...rest}>
      {(title || actions) && (
        <header>
          {title && <h2>{title}</h2>}
          {actions}
        </header>
      )}
      <div className="lt-body">{children}</div>
    </section>
  );
}

export function EmptyState({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="lt-empty">
      <h3 className="lt-empty-title">{title}</h3>
      {children && <p className="lt-empty-body">{children}</p>}
      {action}
    </div>
  );
}

export function Tabs({
  items,
  value,
  onChange,
  label,
  labels,
}: {
  items: readonly string[];
  value: string;
  onChange: (value: string) => void;
  label: string;
  labels?: Readonly<Record<string, string>>;
}) {
  return (
    <SectionTabs label={label} value={value} onChange={onChange} items={items.map((id) => ({ value: id, label: labels?.[id] ?? id }))} />
  );
}

export function Dialog({
  title,
  children,
  onClose,
  footer,
  sheet,
}: {
  title: ReactNode;
  children: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  sheet?: string;
}) {
  const { t, languageFor } = uiCopy.useCopy();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalDialog(ref);
  return (
    <dialog
      className="lt-sheet"
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <header className="lt-sheet-head">
        <h2 id={titleId} className="lt-sheet-title">
          {title}
        </h2>
        <Button tone="quiet" aria-label={t('closeDialog')} lang={languageFor('closeDialog')} onClick={onClose}>
          ×
        </Button>
      </header>
      {footer ? (
        <div className="lt-sheet-frame" data-sheet={sheet}>
          <div className="lt-sheet-body">{children}</div>
          <footer className="lt-sheet-foot">{footer}</footer>
        </div>
      ) : (
        <div className="lt-sheet-body" data-sheet={sheet}>
          {children}
        </div>
      )}
    </dialog>
  );
}
