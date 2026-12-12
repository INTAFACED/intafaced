import { useId, useRef, type ReactNode } from 'react';
import { Icon, Key, Tag } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-wayin.css';
import { useModalDialog } from '../../../shared/modal-dialog';

const WAY_IN_CARDS = 4;

export function WayInFrame({
  title,
  closeLabel,
  onClose,
  card,
  children,
}: {
  title: ReactNode;
  closeLabel: string;
  onClose: () => void;
  card?: number | undefined;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalDialog(ref);
  return (
    <dialog
      ref={ref}
      data-system="app"
      data-room="way-in"
      data-testid="way-in"
      className="app-shell app-sheet app-wi"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="app-sheet__grab" aria-hidden="true" />
      <div className="app-sheet__head">
        <h2 className="app-head" id={titleId}>
          {title}
        </h2>
        <Tag test>TEST</Tag>
        <Key variant="quiet" aria-label={closeLabel} onClick={onClose}>
          <Icon name="close" />
        </Key>
      </div>
      {card !== undefined && (
        <div className="app-wi__cards" aria-hidden="true" data-card={card}>
          {Array.from({ length: WAY_IN_CARDS }, (_, i) => (
            <i key={i} data-state={i + 1 < card ? 'done' : i + 1 === card ? 'now' : 'next'} />
          ))}
        </div>
      )}
      <div className="app-sheet__body">{children}</div>
    </dialog>
  );
}

export function WayInFoot({ label, children }: { label?: ReactNode; children: ReactNode }) {
  return (
    <div className="app-sheet__foot app-sheet__foot--end app-wi__foot">
      <span className="app-label">{label}</span>
      {children}
    </div>
  );
}

export function WayInLede({ children, role }: { children: ReactNode; role?: 'status' }) {
  return (
    <p className="app-wi__lede" role={role}>
      {children}
    </p>
  );
}

export function WayInRefusal({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <div id={id} className="app-wi__refusal" role="alert">
      <span className="app-wi__refusal-mark" aria-hidden="true">
        <Icon name="alert" small />
      </span>
      <div className="app-wi__refusal-main">{children}</div>
    </div>
  );
}
