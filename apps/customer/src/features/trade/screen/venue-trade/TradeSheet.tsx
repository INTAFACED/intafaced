import { useId, useRef, type ReactNode } from 'react';
import { appProductNow } from '@intafaced/ui/product';
import { Icon, Key, SheetGrab } from '@intafaced/ui/app';
import { useModalDialog } from '../../../../shared/modal-dialog';
import { useWhenSet } from '../../../../shared/outside';
import { uiCopy } from '../../../../shared/ui-copy';
import { PracticeMark } from '../../../../shared/PracticeMark';

export function TradeSheet({
  testId,
  wallet,
  title,
  step,
  focusId,
  back,
  busy,
  onClose,
  onReview,
  closeKey = true,
  tabs,
  foot,
  children,
}: {
  testId: string;
  wallet: string | null;
  title: string;
  step: string;
  focusId?: string;
  back?: { label: string; onPress: () => void };
  busy?: boolean;
  onClose: () => void;
  onReview?: () => void;
  closeKey?: boolean;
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
    const typed = step === 'form' && appProductNow() === 'desktop' ? sheet.querySelector('input') : null;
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
      className="app-sheet app-tradesheet--dialog app-plane--glass"
      data-testid={testId}
      data-mode="venue"
      data-step={step}
      data-wallet={wallet ?? undefined}
      aria-labelledby={titleId}
      aria-busy={busy || undefined}
      onKeyDown={(event) => {
        if (!onReview || event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
        event.preventDefault();
        if (!event.repeat && !busy) onReview();
      }}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        leave();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && step === 'form') onClose();
      }}
    >
      <SheetGrab />
      <div className="app-sheet__head">
        {back ? (
          <Key variant="quiet" aria-label={back.label} disabled={busy} onClick={back.onPress}>
            <Icon name="back" />
          </Key>
        ) : null}
        <h2 className="app-head" id={titleId} tabIndex={-1}>
          {title}
          <PracticeMark />
        </h2>
        {closeKey ? (
          <Key variant="quiet" aria-label={t('closeDialog')} lang={languageFor('closeDialog')} disabled={busy} onClick={onClose}>
            <Icon name="close" />
          </Key>
        ) : null}
      </div>
      {tabs}
      <div className="app-sheet__body">{children}</div>
      {foot}
    </dialog>
  );
}
