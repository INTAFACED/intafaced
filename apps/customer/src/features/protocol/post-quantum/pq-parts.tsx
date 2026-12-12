import type { ReactNode } from 'react';
import { localeDateTime } from '@intafaced/i18n/display';
import { Fail, Key, Panel } from '@intafaced/ui/app';
import type { Refusal } from '@intafaced/ui/lit/templates';
import { postQuantumCopy } from './post-quantum-copy';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-account.css';
import '@intafaced/ui/app/parts-wayin.css';

/** The room's one date style: day, month and minute, as the drawing writes them. */
export const when = (at: Date) => localeDateTime(at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

type Marks = Record<`data-${string}`, string | boolean | undefined>;

export function Addr({ children, marks }: { children: ReactNode; marks?: Marks }) {
  return (
    <code {...marks} className="app-addr">
      {children}
    </code>
  );
}

export function PressKey({
  lime = false,
  wide = false,
  off = false,
  busy = false,
  onPress,
  children,
}: {
  lime?: boolean;
  wide?: boolean;
  off?: boolean;
  busy?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const press = { 'aria-disabled': off || undefined, 'aria-busy': busy || undefined, onClick: off ? undefined : onPress };
  return lime ? (
    <Key variant="lime" wide={wide ? 'money-last-step' : undefined} {...press}>
      {children}
    </Key>
  ) : (
    <Key variant="grey" {...press}>
      {children}
    </Key>
  );
}

export function UsdcFigure({ figure, test, marks }: { figure: string; test: boolean; marks?: Marks }) {
  return (
    <div className="app-levelhead">
      <div className="app-hero app-num" {...marks}>
        {test ? <span className="app-hero__cur">TEST </span> : null}
        <span className="app-hero__figure">{figure}</span> <span className="app-hero__cur">USDC</span>
      </div>
    </div>
  );
}

export function Unread({ name, onRetry }: { name: string; onRetry: () => void }) {
  const { t } = postQuantumCopy.useCopy();
  return (
    <Fail
      name={name}
      action={
        <Key variant="line" onClick={onRetry}>
          {t('tryAgain')}
        </Key>
      }
    />
  );
}

const bringIntoView = (box: HTMLDivElement | null) => box?.scrollIntoView?.({ block: 'center' });

export function RefusalWords({ refusal }: { refusal: Refusal }) {
  const { action } = refusal;
  return (
    <div ref={bringIntoView} className="app-refusal" data-refusal={refusal.variant} role="alert">
      <h3 className="app-head">{refusal.title}</h3>
      <p>{refusal.body}</p>
      {refusal.reference ? <code>{refusal.reference}</code> : null}
      {action ? (
        <div>
          {action.onPress ? (
            <Key variant="line" onClick={action.onPress}>
              {action.label}
            </Key>
          ) : (
            <Key variant="line" href={action.href}>
              {action.label}
            </Key>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function RefusalPanel({ refusal }: { refusal: Refusal }) {
  return (
    <div className="app-c12">
      <Panel>
        <RefusalWords refusal={refusal} />
      </Panel>
    </div>
  );
}
