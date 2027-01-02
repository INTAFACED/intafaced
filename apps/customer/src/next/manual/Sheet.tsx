/**
 * A page of the manual beside what somebody is doing. It covers nothing they have to press (a room names its form `--works`, manual.css) and takes no key from them: the order they were
 * writing stays as it is, and they can go on with it while the page is open. On a phone it lies over the room, and the phone's own way back closes it.
 */
import { useEffect, useRef, type JSX } from 'react';
import type { Visit } from '../base/house.ts';
import { manual, manualHref, type OpenAt } from '../base/manual.ts';
import { Article, List } from './Read.tsx';
import { pageOf } from './index.ts';

export default function Sheet({
  at,
  phone,
  desk,
  size,
  leave,
}: {
  at: OpenAt;
  phone: boolean;
  /** Beside the desk, whose sizes it then speaks. */ desk?: boolean;
  /** The desk is drawn smaller than this, which keeps its own size. */ size: number;
  leave(to: Visit): void;
}): JSX.Element {
  const box = useRef<HTMLElement>(null),
    page = pageOf(at.id);
  // The keyboard comes along, and goes back to where it was.
  useEffect(() => {
    const was = document.activeElement,
      here = box.current;
    return () => {
      // Somebody who went on with their order keeps the field they are in.
      const on = document.activeElement;
      if (was instanceof HTMLElement && was.isConnected && (on === document.body || here?.contains(on))) was.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    box.current?.querySelector('.mn-roll')?.scrollTo(0, 0);
    box.current?.querySelector('h1')?.focus({ preventScroll: true });
  }, [at.id]);
  useEffect(() => {
    if (!phone) return;
    // The same step once more: the room's own steps find themselves unchanged when this one is gone.
    history.pushState(history.state, '', location.href);
    let stands = true;
    const back = (): void => {
      stands = false;
      manual.close();
    };
    addEventListener('popstate', back);
    return () => {
      removeEventListener('popstate', back);
      if (stands) history.back();
    };
  }, [phone]);
  const act = page?.act,
    to = act && (phone ? act.phone : act.desktop);
  return (
    <aside
      ref={box}
      className={`manual mn-sheet ${phone ? 'mn-phone' : `mn-${at.side ?? 'free'}${desk ? ' mn-desk' : ''}`}`}
      aria-label="Manual"
      style={size === 1 ? undefined : { zoom: size }}
      onKeyDown={(e) => {
        // What is typed here is no shortcut of the desk.
        e.stopPropagation();
        if (e.key === 'Escape') manual.close();
      }}
    >
      <header>
        <button type="button" onClick={() => manual.open()} aria-current={page ? undefined : 'page'}>
          Manual
        </button>
        <a href={manualHref(at.id)} target="_blank" rel="noopener">
          Open as a page
        </a>
        <button type="button" className="mn-x" aria-label="Close the manual" onClick={manual.close}>
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      <div className="mn-roll">
        {page ? (
          <Article
            page={page}
            to={manual.open}
            act={
              act && to ? (
                <button
                  type="button"
                  className="mn-act"
                  onClick={() => {
                    const go = (): void => (manual.way() ?? leave)(to);
                    if (!phone) return go();
                    // The sheet takes back its own step first. One pushed before that would be the one that goes.
                    addEventListener('popstate', () => setTimeout(go), { once: true });
                    manual.close();
                  }}
                >
                  {act.words}
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <h1 tabIndex={-1}>Manual</h1>
            <List to={manual.open} />
          </>
        )}
      </div>
    </aside>
  );
}
