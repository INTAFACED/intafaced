/** What every step at the door is made of: its head, its one main press, a refusal where it belongs, and the order that is on its way. */
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type JSX, type ReactNode } from 'react';
import { useNow } from '../../base/use-live.ts';
import type { DoorOrder, Person } from '../../plug/person.ts';

/** The account's own pages that the door leads to. */
export const SAFE = { security: '/uc/safe', gotIn: '/uc/safe/compromised', codes: '/uc/safe?at=codes' } as const;
const ICON = {
  passkey:
    'M6.500 9.500a3 3 0 1 1 0-6 3 3 0 0 1 0 6ZM1.800 15.200c0-2.600 2-4.200 4.700-4.200.900 0 1.700.200 2.400.500M13 9.800a2.300 2.300 0 1 0-1.200-4.300M12.300 9.600v5.600l1.300-1.200M12.300 12h1.600',
  wallet: 'M2.800 5.500h12.400v9H2.800zM2.800 5.500 12 2.800v2.700M11.900 10h.2',
  password: 'M4 8.200h10v6.600H4zM6 8.200V6a3 3 0 0 1 6 0v2.200',
  mail: 'M2.800 4.500h12.400v9H2.800zM2.800 5.200 9 9.800l6.200-4.600',
  person:
    'M9 8.600a2.900 2.900 0 1 0 0-5.800 2.900 2.900 0 0 0 0 5.800ZM3.600 15.200c.300-2.800 2.500-4.400 5.400-4.400s5.100 1.600 5.400 4.400',
  phone: 'M5.500 2.600h7v12.800h-7zM8.200 13.200h1.600',
  frozen: 'M9 2.400v13.200M3.300 5.700l11.400 6.600M14.700 5.700 3.300 12.300',
  back: 'M10.800 4.200 6 9l4.800 4.800',
} as const;
export const Icon = ({ of }: { of: keyof typeof ICON }): JSX.Element => (
  <svg viewBox="0 0 18 18" aria-hidden>
    <path d={ICON[of]} />
  </svg>
);

export type Enter = Person['enter'];
type No = { field: string | null; words: string };
/** Gives an order, keeps what was refused beside the field it is about, and knows which press is waiting. */
export function useOrder(enter: Enter): {
  no: No | null;
  /** What the last order that went through said. */ said: string | null;
  waits: DoorOrder['do'] | null;
  give(order: DoorOrder): Promise<boolean>;
  clear(): void;
} {
  const [no, say] = useState<No | null>(null),
    [said, tell] = useState<string | null>(null),
    [waits, wait] = useState<DoorOrder['do'] | null>(null),
    here = useRef(true);
  useLayoutEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  return {
    no,
    said,
    waits,
    clear: () => say(null),
    async give(order) {
      say(null);
      wait(order.do);
      const answer = await enter(order);
      if (!here.current) return answer.result === 'done';
      wait(null);
      tell(answer.result === 'done' ? answer.words : null);
      if (answer.result === 'refused') say({ field: answer.field ?? null, words: answer.words });
      else if (answer.result === 'unanswered') say({ field: null, words: answer.words });
      return answer.result === 'done';
    },
  };
}

export function Head({ title, back, children }: { title: string; back?: (() => void) | undefined; children?: ReactNode }): JSX.Element {
  return (
    <header className="dr-head">
      <h1>
        {back ? (
          <button type="button" className="back-to dr-back" aria-label="Back" onClick={back}>
            <Icon of="back" />
          </button>
        ) : null}
        {title}
      </h1>
      {children ? <p>{children}</p> : null}
    </header>
  );
}
export const Refusal = ({ no, good }: { no: No | string | null; good?: boolean | undefined }): JSX.Element => (
  <p className={good ? 'dr-no dr-good' : 'dr-no'} role="alert">
    {typeof no === 'string' ? no : no?.words}
  </p>
);
/**
 * An iPhone takes the hand out of the field as soon as a button is pressed, and its keyboard with it. The next step's field can't call it back.
 * So the press leaves the hand where it is.
 */
export const Main = ({ children, off, busy }: { children: ReactNode; off?: boolean; busy?: boolean }): JSX.Element => (
  <button type="submit" className="press dr-main" disabled={off} aria-busy={busy} onMouseDown={(e) => e.preventDefault()}>
    {children}
  </button>
);
export const submit =
  (run: () => void) =>
  (e: FormEvent): void => {
    e.preventDefault();
    run();
  };

/** When a new code may be asked for, and the press for it. */
export function Again({ from, give, waits }: { from: number; give(): void; waits: boolean }): JSX.Element {
  const left = Math.ceil((from - useNow(1000)) / 1000);
  return (
    <button type="button" className="dr-text" disabled={left > 0 || waits} onClick={give}>
      {left > 0 ? `Resend code in ${left} s` : 'Resend code'}
    </button>
  );
}
export function Secret({
  label,
  value,
  set,
  wrong,
  busy,
  fresh,
  most = 200,
  first,
  rule,
}: {
  label: string;
  value: string;
  set(v: string): void;
  wrong: boolean;
  busy: boolean;
  /** One they choose now. */ fresh?: boolean;
  most?: number;
  /** The hand goes there at once. */ first?: boolean;
  /** Where the rule stands that it has to meet. */ rule?: string;
}): JSX.Element {
  const id = useId(),
    [shown, show] = useState(false);
  return (
    <div className={`field dr-field${wrong ? ' wrong' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name="password"
        placeholder=" "
        type={shown ? 'text' : 'password'}
        autoComplete={fresh ? 'new-password' : 'current-password'}
        maxLength={most}
        autoFocus={first}
        enterKeyHint="go"
        aria-describedby={rule}
        readOnly={busy}
        aria-invalid={wrong}
        value={value}
        onChange={(e) => set(e.currentTarget.value)}
      />
      <button type="button" aria-label={shown ? 'Hide the password' : 'Show the password'} onClick={() => show(!shown)}>
        {shown ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}
