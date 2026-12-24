/** What every step at the door is made of: its head, its one main press, a refusal where it belongs, and the order that is on its way. */
import { useLayoutEffect, useRef, useState, type FormEvent, type JSX, type ReactNode } from 'react';
import type { DoorOrder, Person } from '../../plug/person.ts';

/** Pages of today's app that the new front doesn't draw yet. */
export const TODAY = { cantGetIn: '/cannot-sign-in', forgot: '/findPwd', appeal: '/appeal', security: '/uc/safe' } as const;
const ICON = {
  passkey:
    'M6.500 9.500a3 3 0 1 1 0-6 3 3 0 0 1 0 6ZM1.800 15.200c0-2.600 2-4.200 4.700-4.200.900 0 1.700.200 2.400.500M13 9.800a2.300 2.300 0 1 0-1.200-4.300M12.300 9.600v5.600l1.300-1.200M12.300 12h1.600',
  wallet: 'M2.800 5.500h12.400v9H2.800zM2.800 5.500 12 2.800v2.700M11.900 10h.2',
  password: 'M4 8.200h10v6.600H4zM6 8.200V6a3 3 0 0 1 6 0v2.200',
  mail: 'M2.800 4.500h12.400v9H2.800zM2.800 5.200 9 9.800l6.200-4.600',
  person:
    'M9 8.600a2.900 2.900 0 1 0 0-5.800 2.900 2.900 0 0 0 0 5.800ZM3.600 15.200c.300-2.800 2.500-4.400 5.400-4.400s5.100 1.600 5.400 4.400',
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
  waits: DoorOrder['do'] | null;
  give(order: DoorOrder): Promise<boolean>;
  clear(): void;
} {
  const [no, say] = useState<No | null>(null),
    [waits, wait] = useState<DoorOrder['do'] | null>(null),
    here = useRef(true);
  useLayoutEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  return {
    no,
    waits,
    clear: () => say(null),
    async give(order) {
      say(null);
      wait(order.do);
      const answer = await enter(order);
      if (!here.current) return answer.result === 'done';
      wait(null);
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
export const Refusal = ({ no }: { no: No | string | null }): JSX.Element => (
  <p className="dr-no" role="alert">
    {typeof no === 'string' ? no : no?.words}
  </p>
);
export const Main = ({ children, off, busy }: { children: ReactNode; off?: boolean; busy?: boolean }): JSX.Element => (
  <button type="submit" className="press dr-main" disabled={off} aria-busy={busy}>
    {children}
  </button>
);
export const submit =
  (run: () => void) =>
  (e: FormEvent): void => {
    e.preventDefault();
    run();
  };
