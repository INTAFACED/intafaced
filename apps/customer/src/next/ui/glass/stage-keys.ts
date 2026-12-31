/** Small helpers shared by Home and the Stage sheet, kept separate so cold-open Home does not load Stage or its forms. */
import { useEffect, useRef } from 'react';
import { composing } from '../../base/keys.ts';
import type { Dec } from '../../plug.ts';
import type { Page } from '../columns/trail.ts';

export interface RoomProps {
  trail: readonly Page[];
  back(to: number): void;
  shut(): void;
  /** It is built before anybody goes there: all of it at once, and nothing kept for a second frame. */
  ahead?: true;
}

export const brief = (v: Dec): string => {
  const n = Number(v);
  return n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(0)}M` : `${(n / 1e3).toFixed(0)}K`;
};

/** While something is on its way out, Escape leads nowhere: whoever went back could send the same again before the first has its answer. */
let going = 0;
export const onItsWay = (): boolean => going > 0;
export function useGoing(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    going++;
    return () => {
      going--;
    };
  }, [on]);
}

/** A dialog over the page has Escape to itself: the browser closes it, but only while nobody has taken the key. One on a page that is hidden isn't over this one. */
export const dialogOver = (): boolean => [...document.querySelectorAll('dialog[open]')].some((one) => one.checkVisibility());

export function useStageKeys(on: boolean, back: () => void, capture = false): void {
  const b = useRef(back);
  b.current = back;
  useEffect(() => {
    if (!on) return;
    const f = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !composing(e) && !e.repeat && !e.defaultPrevented && !dialogOver()) {
        e.preventDefault();
        if (!onItsWay()) b.current();
      }
    };
    addEventListener('keydown', f, capture);
    return () => removeEventListener('keydown', f, capture);
  }, [on, capture]);
}
