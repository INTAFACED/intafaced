/** Small things that every page of the Get paid room uses. */
import { createContext, useContext, useRef, useState, type ComponentType, type JSX, type ReactNode } from 'react';
import { sum } from '../../../get-paid/words.ts';
import type { Dec } from '../../../plug.ts';
import type { Page } from '../../columns/trail.ts';
import type { Came, Done, GetPaidPart } from '../../../plug/rooms/get-paid.ts';
import { Letter } from '../family.tsx';
import { timeOf } from './says.ts';

export interface BoxProps {
  readonly title?: string;
  readonly more?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}
export interface Here {
  readonly engine: GetPaidPart;
  readonly to: (at: string) => void;
  readonly door: () => void;
  readonly Box: ComponentType<BoxProps>;
  /** Pressed and held, as this screen does it. */
  readonly Hold: ComponentType<{ readonly off: boolean; go(): void; readonly children: ReactNode }>;
  /** The review of moving wallet money to trading. */
  readonly trade: (amount: Dec) => void;
  /** Opens a page of Money, for money that has to come into the wallet first. */
  readonly money: (page: Page) => void;
  /** Whether that room is open. */
  readonly has: (room: string) => boolean;
  /** Leaves to another room of the app. */
  readonly go: (room: string) => void;
}
export const HereIs = createContext<Here>(null as never);
export const useHere = (): Here => useContext(HereIs);

export const No = ({ words }: { words: string | null }): JSX.Element | null =>
  words === null ? null : (
    <p className="rk-warn" role="alert">
      {words}
    </p>
  );
/** One press at a time. What it made comes back, or null and the words of why not. */
export function useGo(): {
  busy: boolean;
  no: string | null;
  /** Its stable code. */ why: string | null;
  run<T>(work: () => Promise<Done<T>>): Promise<T | null>;
} {
  const [busy, wait] = useState(false),
    [no, say] = useState<string | null>(null),
    [why, because] = useState<string | null>(null),
    on = useRef(false);
  return {
    busy,
    no,
    why,
    async run(work) {
      if (on.current) return null;
      on.current = true;
      wait(true);
      say(null);
      because(null);
      try {
        const is = await work();
        if ('done' in is) return is.done;
        say(is.words);
        because(is.refused);
        return null;
      } catch {
        say('No answer yet. Look here again in a moment.');
        return null;
      } finally {
        on.current = false;
        wait(false);
      }
    },
  };
}
export function Copy({ of, words = 'Copy' }: { of: string; words?: string }): JSX.Element {
  const [said, say] = useState<string | null>(null);
  return (
    <button
      type="button"
      className="m-copy"
      onClick={() =>
        void navigator.clipboard.writeText(of).then(
          () => {
            say('Copied');
            setTimeout(() => say(null), 1_800);
          },
          () => say('Copy it by hand'),
        )
      }
    >
      {said ?? words}
    </button>
  );
}

export function CameRow({ came: c, press }: { came: Came; press?: () => void }): JSX.Element {
  const gone = c.left === '0' && c.backComing === '0';
  return (
    <button type="button" className="gr-row" disabled={!press} onClick={press}>
      <Letter of={c.from} dim={gone} />
      <span>
        <b>{c.from}</b>
        <small>
          {gone
            ? `${c.for} · given back`
            : c.back !== '0'
              ? `${c.for} · ${sum(c.back)} given back`
              : c.stray
                ? `${c.for} · sent without buying`
                : c.for}
        </small>
      </span>
      <span className="much">
        <b className={gone ? 'none' : 'in'}>+{sum(c.amount)}</b>
        <small>{c.final ? timeOf(c.at) : 'certain soon'}</small>
      </span>
    </button>
  );
}
