import { useId, useRef, type ReactNode } from 'react';
import {
  ChipGroup,
  Fail,
  Icon,
  Key,
  Note,
  Row,
  Seg,
  Skel,
  TextField,
  type IconName,
  OnlyOn,
  useAppProduct,
  SheetGrab,
} from '@intafaced/ui/app';
import { navigate } from '../../../app/location';
import { isHiddenPath } from '../../../app/feature-registry';
import { useModalDialog } from '../../../shared/modal-dialog';
import { uiCopy } from '../../../shared/ui-copy';
import type { KitAction } from './kit-parts';

type Marks = Record<`data-${string}`, string | undefined>;

const DRAWN = {
  flip: 'M8 4v16M8 20l-3.5-3.5M8 20l3.5-3.5M16 20V4M16 4l-3.5 3.5M16 4l3.5 3.5',
  swap: 'M4 8h15l-3.5-3.5M20 16H5l3.5 3.5',
  history: 'M12 3.2a8.8 8.8 0 1 1 0 17.6 8.8 8.8 0 0 1 0-17.6zM12 7.5V12l3 2',
} as const;

export function DrawnIcon({ name }: { name: keyof typeof DRAWN }) {
  return (
    <svg className="app-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={DRAWN[name]} />
    </svg>
  );
}

export function SheetFrame({
  testId,
  label,
  marks,
  busy,
  children,
}: {
  testId: string;
  label: string;
  marks?: Marks;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <section {...marks} data-testid={testId} className="app-sheet app-tradesheet" aria-label={label} aria-busy={busy || undefined}>
      {children}
    </section>
  );
}

export function SheetHead({ title, end, testId }: { title: ReactNode; end?: ReactNode; testId?: string }) {
  return (
    <div className="app-sheet__head" data-testid={testId}>
      <h2 className="app-head">{title}</h2>
      {end}
    </div>
  );
}

export function SheetBody({ children }: { children: ReactNode }) {
  return <div className="app-sheet__body">{children}</div>;
}

export const signInHref = (back = `${location.pathname}${location.search}`) => `/login?redirect=${encodeURIComponent(back)}`;

export type TradeTab = 'buy' | 'sell' | 'convert';

export function TradeTabs({
  chosen,
  label,
  words,
  onSide,
}: {
  chosen: TradeTab;
  label: string;
  words: Record<TradeTab, string>;
  onSide?: (side: 'buy' | 'sell') => void;
}) {
  const href: Record<TradeTab, string> = { buy: '/trade/buy', sell: '/trade/buy?side=sell', convert: '/trade/convert' };
  const tabs = (['buy', 'sell', 'convert'] as const).filter((tab) => tab === chosen || !isHiddenPath(href[tab].split('?')[0]!));
  return (
    <Seg
      label={label}
      chosen={chosen}
      options={tabs.map((tab) => ({ id: tab, label: words[tab] }))}
      onChoose={(tab) => {
        if (tab === chosen) return;
        if (onSide && tab !== 'convert') onSide(tab);
        else navigate(href[tab]);
      }}
    />
  );
}

function ActionKey({ action }: { action: KitAction }) {
  return action.href ? (
    <Key variant="line" href={action.href}>
      {action.label}
    </Key>
  ) : (
    <Key variant="line" onClick={action.onClick}>
      {action.label}
    </Key>
  );
}

export type SheetStateProps = { testId?: string } & (
  | { kind: 'loading'; rows?: number; label?: string }
  | { kind: 'empty'; title: ReactNode; body?: ReactNode; action?: KitAction }
  | { kind: 'error'; title: string; onRetry: () => void; retryLabel: string }
  | { kind: 'refused'; title: string; body: ReactNode; code?: string | null; action?: KitAction }
);

export function SheetState(props: SheetStateProps) {
  if (props.kind === 'loading')
    return (
      <div data-testid={props.testId} data-kind="loading" role="status" aria-busy="true" aria-label={props.label}>
        <Skel rows={props.rows ?? 3} label={props.label} />
      </div>
    );
  if (props.kind === 'empty')
    return (
      <div data-testid={props.testId} data-kind="empty">
        <Note center tight name={props.title} sub={props.body} keys={props.action ? <ActionKey action={props.action} /> : undefined} />
      </div>
    );
  if (props.kind === 'error')
    return (
      <div data-testid={props.testId} data-kind="error" data-refusal="unreachable" className="app-box">
        <Fail
          name={props.title}
          action={
            <Key variant="line" onClick={props.onRetry}>
              {props.retryLabel}
            </Key>
          }
        />
      </div>
    );
  return (
    <div data-testid={props.testId} data-kind="refused" data-refusal="refused" className="app-box">
      <div className="app-note">
        <span className="app-note__name">{props.title}</span>
        <p>{props.body}</p>
        {props.action ? <ActionKey action={props.action} /> : null}
        {props.code ? <span className="app-note__sub">{props.code}</span> : null}
      </div>
    </div>
  );
}

export function SheetNotice({
  role,
  testId,
  marks,
  title,
  children,
  keys,
}: {
  role?: 'alert' | 'status' | 'note';
  testId?: string;
  marks?: Marks;
  title?: ReactNode;
  children?: ReactNode;
  keys?: ReactNode;
}) {
  return (
    <div {...marks} className="app-box app-tradenote" role={role} data-testid={testId}>
      {title !== undefined ? <span className="app-note__name">{title}</span> : null}
      {children !== undefined ? <p>{children}</p> : null}
      {keys !== undefined ? <div className="app-tradenote__keys">{keys}</div> : null}
    </div>
  );
}

export type SheetLine = {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  testId?: string;
  line?: string;
  total?: boolean;
  desktop?: boolean;
};

export function SheetLines({ lines, label, marks }: { lines: readonly (SheetLine | null | false)[]; label?: string; marks?: Marks }) {
  const product = useAppProduct();
  return (
    <dl className="app-lines" aria-label={label} {...marks}>
      {lines
        .filter((l): l is SheetLine => Boolean(l) && (product === 'desktop' || !(l as SheetLine).desktop))
        .map((l, i) => (
          <div
            key={l.line ?? i}
            data-slot="key-value-row"
            data-total={l.total || undefined}
            className={l.total ? 'app-lines__tot' : undefined}
          >
            <dt>{l.label}</dt>
            <dd data-testid={l.testId} data-line={l.line}>
              {l.value}
              {l.note !== undefined ? <span className="app-tradelines__note">{l.note}</span> : null}
            </dd>
          </div>
        ))}
    </dl>
  );
}

export function SheetDialog({
  title,
  description,
  onClose,
  alert = false,
  back,
  testId,
  foot,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  alert?: boolean;
  back?: { label: string; onPress: () => void };
  testId?: string;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const { t, languageFor } = uiCopy.useCopy();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useModalDialog(ref);
  return (
    <dialog
      ref={ref}
      className="app-sheet app-tradesheet--dialog app-plane--glass"
      role={alert ? 'alertdialog' : undefined}
      data-testid={testId}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (!alert && event.target === event.currentTarget) onClose();
      }}
    >
      <SheetGrab />
      <div className="app-sheet__head">
        {back ? (
          <Key variant="quiet" aria-label={back.label} onClick={back.onPress}>
            <Icon name="back" />
          </Key>
        ) : null}
        <h2 className="app-head" id={titleId}>
          {title}
        </h2>
        {alert ? null : (
          <Key variant="quiet" aria-label={t('closeDialog')} lang={languageFor('closeDialog')} onClick={onClose}>
            <Icon name="close" />
          </Key>
        )}
      </div>
      <div className="app-sheet__body">
        {description ? (
          <p id={descriptionId} className="app-label app-t2">
            {description}
          </p>
        ) : null}
        {children}
      </div>
      {foot !== undefined ? <div className="app-sheet__foot">{foot}</div> : null}
    </dialog>
  );
}

export function AmountEntry({
  label,
  unit,
  value,
  onChange,
  onBlur,
  disabled,
  invalid,
  hint,
  hintRole,
  note,
  pad = false,
  hideLabel,
}: {
  label: string;
  hideLabel?: boolean;
  unit: string;
  value: string;
  onChange: (raw: string) => void;
  onBlur?: () => void;
  disabled?: boolean;
  invalid?: boolean;
  hint?: ReactNode;
  hintRole?: 'alert';
  note?: ReactNode;
  pad?: boolean;
}) {
  const hintId = useId();
  const size = value.length > 11 ? 'title' : value.length > 8 ? 'hero' : undefined;
  return (
    <div className="app-entry app-tradeentry">
      <div className="app-entry__amount app-num">
        <TextField
          label={label}
          hideLabel={hideLabel}
          data-size={size}
          type="text"
          inputMode={pad ? 'none' : 'decimal'}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          placeholder="0"
          value={value}
          disabled={disabled}
          bad={invalid}
          aria-invalid={invalid || undefined}
          aria-describedby={hint ? hintId : undefined}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
        />
        <span className="app-entry__cur">{unit}</span>
      </div>
      {note !== undefined ? <span className="app-entry__note">{note}</span> : null}
      {hint ? (
        <span id={hintId} className="app-entry__note app-entry__warn" role={hintRole}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

const PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'] as const;

export function AmountPad({
  onKey,
  label,
  deleteLabel,
}: {
  onKey: (next: (typed: string) => string) => void;
  label: string;
  deleteLabel: string;
}) {
  return (
    <OnlyOn on="phone">
      <div className="app-pad" role="group" aria-label={label}>
        {PAD.map((k) => (
          <Key
            key={k}
            variant="quiet"
            aria-label={k === 'back' ? deleteLabel : undefined}
            onClick={() => onKey((typed) => (k === 'back' ? typed.slice(0, -1) : `${typed === '0' && k !== '.' ? '' : typed}${k}`))}
          >
            {k === 'back' ? '⌫' : k}
          </Key>
        ))}
      </div>
    </OnlyOn>
  );
}

export type QuickKeyItem = { id: string; label: string; onPress: () => void; disabled?: boolean };

export function QuickKeys({ label, keys }: { label: string; keys: readonly (QuickKeyItem | null | false)[] }) {
  const shown = keys.filter((k): k is QuickKeyItem => Boolean(k));
  if (shown.length === 0) return null;
  return (
    <ChipGroup
      quick
      label={label}
      chosen={null}
      options={shown.map((k) => ({ id: k.id, label: k.label }))}
      onChoose={(id) => {
        const key = shown.find((k) => k.id === id);
        if (key && !key.disabled) key.onPress();
      }}
    />
  );
}

export function PickRow({
  lead,
  sub,
  name,
  end,
  onPress,
  label,
  testId,
  nameTestId,
}: {
  lead: ReactNode;
  sub: ReactNode;
  name: ReactNode;
  end?: ReactNode;
  onPress?: () => void;
  label?: string;
  testId?: string;
  nameTestId?: string;
}) {
  const inside = (
    <>
      <span className="app-row__lead">{lead}</span>
      <span className="app-row__main" data-testid={testId ? `${testId}__text` : undefined}>
        <span className="app-row__sub">{sub}</span>
        <span className="app-row__name" data-testid={nameTestId}>
          {name}
        </span>
      </span>
      {end !== undefined ? <span className="app-row__end">{end}</span> : null}
      {onPress ? (
        <span className="app-row__chev">
          <Icon name="chev" small />
        </span>
      ) : null}
    </>
  );
  return onPress ? (
    <div className="app-tradepick app-tradecoin">
      <Key variant="quiet" data-testid={testId} aria-label={label} aria-haspopup="dialog" onClick={onPress}>
        {inside}
      </Key>
    </div>
  ) : (
    <div className="app-row app-row--plain app-tradecoin" data-testid={testId} data-static="true">
      {inside}
    </div>
  );
}

export function ListRow({ testId, marks, ...row }: { testId?: string; marks?: Marks } & Parameters<typeof Row>[0]) {
  return (
    <li {...marks} data-testid={testId}>
      <Row {...row} />
    </li>
  );
}

export function SheetLine({
  children,
  testId,
  role,
  marks,
}: {
  children: ReactNode;
  testId?: string;
  role?: 'status' | 'alert';
  marks?: Marks;
}) {
  return (
    <p {...marks} className="app-label app-t2 app-tradesheet__line" data-testid={testId} role={role}>
      {children}
    </p>
  );
}

export type { IconName };
