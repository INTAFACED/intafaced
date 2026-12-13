import {
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { Choice, Icon, IconKey, Key, Note, Skel, Tag, TextAreaField as AppTextArea, TextField, type IconName } from '@intafaced/ui/app';
import type { NotConnectedCode } from '@intafaced/ui/lit/templates';
import { isVerifyFirst, type ApiResult } from '../../shared/api';
import { useFailureWords } from '../../shared/failure-words';
import { useModalDialog } from '../../shared/modal-dialog';
import { isTestBuild } from '../../shared/test-build';
import { uiCopy } from '../../shared/ui-copy';
import { VerifyFirstNote } from '../../shared/verify-first';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
const TONES = { primary: 'lime', secondary: 'grey', quiet: 'quiet' } as const;

export function Button({
  tone = 'secondary',
  children,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style'> & {
  tone?: keyof typeof TONES;
  children: ReactNode;
  'data-testid'?: string;
}) {
  return (
    <Key {...rest} variant={TONES[tone]}>
      {children}
    </Key>
  );
}

export function Field({
  label,
  hint,
  error,
  name,
  ...input
}: { label: ReactNode; hint?: ReactNode; error?: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'id'>) {
  return (
    <TextField
      {...input}
      label={label}
      formName={name}
      bad={Boolean(error)}
      aria-invalid={error ? true : undefined}
      hint={
        error ? (
          <>
            {hint} <span role="alert">{error}</span>
          </>
        ) : (
          hint
        )
      }
    />
  );
}

export function TextArea({
  label,
  hint,
  onChange,
  ...area
}: { label: ReactNode; hint?: ReactNode; onChange?: (value: string) => void } & Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'className' | 'id' | 'name' | 'onChange'
>) {
  return <AppTextArea {...area} label={label} hint={hint} onChange={(event) => onChange?.(event.target.value)} />;
}
export { TextArea as TextAreaField };

export function Checkbox({
  checked,
  defaultChecked = false,
  onCheckedChange,
  ...rest
}: {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (next: boolean) => void;
  name?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const [own, setOwn] = useState(defaultChecked);
  return (
    <Choice
      {...rest}
      checked={checked ?? own}
      onChange={(next) => {
        setOwn(next);
        onCheckedChange?.(next);
      }}
    />
  );
}

export function Radio({
  checked = false,
  onSelect,
  ...rest
}: {
  checked?: boolean;
  onSelect?: () => void;
  name?: string;
  value?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return <Choice {...rest} type="radio" checked={checked} onChange={() => onSelect?.()} />;
}

export function EmptyState({ title, body }: { title: ReactNode; body?: ReactNode }) {
  return <Note name={title} sub={body} />;
}

export function ServiceOffNotice({ code, sentence, role }: { code: NotConnectedCode; sentence: string; role?: 'note' | 'status' }) {
  return (
    <p className="service-off app-label app-t2" data-not-connected={code} role={role}>
      {sentence} <span className="app-addr">{code}</span>
    </p>
  );
}

export function Loading({ rows = 2, label }: { rows?: number; label?: ReactNode }) {
  const { t } = uiCopy.useCopy();
  return (
    <div role="status">
      <Skel rows={rows} label={t('loading')} />
      {label && <span data-sr-only="">{label}</span>}
    </div>
  );
}

export function Failure({ result, retry }: { result: Refusal; retry?: () => void }) {
  const words = useFailureWords()(result);
  if (isVerifyFirst(result)) return <VerifyFirstNote code={result.code} />;
  return (
    <div data-testid="failure" role={words.role} className="app-safe__fail">
      <span className="app-fail__main">
        <span className="app-fail__name" lang={words.titleLang}>
          {words.title}
        </span>
        <span className="app-fail__sub" lang={words.bodyLang}>
          {words.body}
        </span>
        {words.reference && <small className="app-addr">{words.reference}</small>}
        {words.action && (
          <a className="app-safe__link" href={words.action.href}>
            {words.action.label}
          </a>
        )}
      </span>
      {retry && words.retry && (
        <Key variant="grey" onClick={retry}>
          {words.retryLabel}
        </Key>
      )}
    </div>
  );
}

export function PageBanner({
  icon,
  title,
  words,
  actions,
  role,
  testId,
  label,
  lang,
}: {
  icon: IconName;
  title: ReactNode;
  words: ReactNode;
  actions?: ReactNode;
  role?: 'alert';
  testId?: string;
  label?: string;
  lang?: string;
}) {
  return (
    <section className="app-banner" role={role} data-testid={testId} aria-label={label} lang={lang}>
      <span className="app-banner__disc" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <div className="app-banner__txt">
        <h2 className="app-head">{title}</h2>
        {words}
      </div>
      {actions && <div className="app-banner__do">{actions}</div>}
    </section>
  );
}

export function Sheet({
  title,
  titleLang,
  description,
  testId,
  onClose,
  children,
}: {
  open?: true;
  title: string;
  titleLang?: string;
  description?: string;
  testId?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = uiCopy.useCopy();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalDialog(ref);
  return (
    <dialog
      ref={ref}
      className="app-sheet app-agentsheet"
      data-testid={testId}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="app-sheet__grab" aria-hidden="true" />
      <div className="app-sheet__head">
        <h2 className="app-head" id={titleId} lang={titleLang}>
          {title}
        </h2>
        {isTestBuild() ? <Tag test>TEST</Tag> : null}
        <IconKey icon="close" label={t('closeDialog')} onPress={onClose} />
      </div>
      <div className="app-sheet__body app-safe">
        {description && <p>{description}</p>}
        {children}
      </div>
    </dialog>
  );
}
