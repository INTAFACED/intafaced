import { useId, useRef, type ReactNode } from 'react';
import { Icon, Key, Tag } from '@intafaced/ui/app';
import { useModalDialog } from '../../../../shared/modal-dialog';
import { useWhenSet } from '../../../../shared/outside';
import { uiCopy } from '../../../../shared/ui-copy';

/** The one Trade sheet: every step is drawn inside this dialog, so nothing ever opens over it. */
export function TradeSheet({
  testId,
  wallet,
  title,
  test,
  testWord,
  step,
  focusId,
  back,
  busy,
  onClose,
  tabs,
  foot,
  children,
}: {
  testId: string;
  wallet: string | null;
  title: string;
  test: boolean;
  testWord: string;
  step: string;
  focusId?: string;
  back?: { label: string; onPress: () => void };
  busy?: boolean;
  onClose: () => void;
  tabs?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const { t, languageFor } = uiCopy.useCopy();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalDialog(ref);
  useWhenSet(step, () => {
    const sheet = ref.current;
    if (!sheet) return;
    const typed = step === 'form' && window.matchMedia('(min-width: 1024px)').matches ? sheet.querySelector('input') : null;
    const named = focusId ? document.getElementById(focusId) : null;
    (named ?? typed ?? document.getElementById(titleId))?.focus();
  });
  const leave = () => {
    if (busy) return;
    if (back) back.onPress();
    else onClose();
  };
  return (
    <dialog
      ref={ref}
      className="app-sheet app-tradesheet--dialog"
      data-testid={testId}
      data-mode="venue"
      data-step={step}
      data-wallet={wallet ?? undefined}
      aria-labelledby={titleId}
      aria-busy={busy || undefined}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        leave();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && step === 'form') onClose();
      }}
    >
      <div className="app-sheet__grab" aria-hidden="true" />
      <div className="app-sheet__head">
        {back ? (
          <Key variant="quiet" aria-label={back.label} disabled={busy} onClick={back.onPress}>
            <Icon name="back" />
          </Key>
        ) : null}
        <h2 className="app-head" id={titleId} tabIndex={-1}>
          {title}
        </h2>
        {test ? <Tag test>{testWord}</Tag> : null}
        <Key variant="quiet" aria-label={t('closeDialog')} lang={languageFor('closeDialog')} disabled={busy} onClick={onClose}>
          <Icon name="close" />
        </Key>
      </div>
      {tabs}
      <div className="app-sheet__body">{children}</div>
      {foot}
    </dialog>
  );
}
