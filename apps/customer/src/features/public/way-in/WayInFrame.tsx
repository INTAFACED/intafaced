import { useId, useRef, type ReactNode } from 'react';
import { DoneSoFar, Door, Icon, Key, Lines, StatusWord, SheetGrab, useAppProduct } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-wayin.css';
import '@intafaced/ui/app/rooms/wayin.css';
import type { ApiResult } from '../../../shared/api';
import { useFailureWords } from '../../../shared/failure-words';
import { useWhenSet } from '../../../shared/outside';
import { useModalDialog } from '../../../shared/modal-dialog';

const WAY_IN_CARDS = 4;

export function WayInFrame({
  title,
  named,
  closeLabel,
  backLabel,
  onBack,
  onClose,
  card,
  children,
}: {
  title: ReactNode;
  named?: string | undefined;
  closeLabel: string;
  backLabel: string;
  onBack?: (() => void) | undefined;
  onClose: () => void;
  card?: number | undefined;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const desktop = useAppProduct() === 'desktop';
  useModalDialog(ref);
  useWhenSet(named ?? title, () => {
    if (ref.current?.open && document.activeElement === document.body) heading.current?.focus();
  });
  return (
    <dialog
      ref={ref}
      data-system="app"
      data-room="way-in"
      data-focus-sheet="v2-solid"
      data-testid="way-in"
      className={desktop ? 'app-shell app-sheet app-wi' : 'app-shell app-sheet app-wi app-plane--glass'}
      data-palette={desktop ? 'trace' : 'titanium'}
      aria-labelledby={named === undefined ? titleId : undefined}
      aria-label={named}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <SheetGrab />
      <div className="app-sheet__head">
        {onBack && (
          <Key variant="quiet" aria-label={backLabel} onClick={onBack}>
            <Icon name="back" />
          </Key>
        )}
        <h2 ref={heading} tabIndex={-1} className="app-head" id={titleId}>
          {title}
        </h2>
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

export function WayInRefusal({
  id,
  children,
  role = 'alert',
  testId,
}: {
  id?: string;
  children: ReactNode;
  role?: string;
  testId?: string;
}) {
  return (
    <div id={id} className="app-wi__refusal" role={role} data-testid={testId}>
      <span className="app-wi__refusal-mark" aria-hidden="true">
        <Icon name="alert" small />
      </span>
      <div className="app-wi__refusal-main">{children}</div>
    </div>
  );
}

export function RefusalWords({ text }: { text: string }) {
  const [, first = text, rest] = /^(.+?[.!?。؟।])\s+(.+)$/su.exec(text) ?? [];
  return (
    <>
      <p>{first}</p> {rest && <p>{rest}</p>}
    </>
  );
}

export function SoFar({ title, steps }: { title: string; steps: readonly { label: string; done: string }[] }) {
  return (
    <DoneSoFar title={title}>
      <Lines lines={steps.map((step) => ({ label: step.label, value: <StatusWord tone="done">{step.done}</StatusWord> }))} />
    </DoneSoFar>
  );
}

export function WayInFailure({ result }: { result: Extract<ApiResult<unknown>, { ok: false }> }) {
  const words = useFailureWords()(result);
  return (
    <WayInRefusal role={words.role} testId="failure">
      <h3 className="app-body">{words.title}</h3>
      <p lang={words.bodyLang}>{words.body}</p>
      {words.action ? <Door href={words.action.href}>{words.action.label}</Door> : null}
      {words.reference ? <small className="app-label">{words.reference}</small> : null}
    </WayInRefusal>
  );
}
