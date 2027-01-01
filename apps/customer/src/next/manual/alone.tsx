/** The manual at its own address: it needs no account and nothing of the rest of the app, so it stands there at once. */
import { useCallback, useEffect, useState, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import '../base/fonts.css';
import '../boot.css';
import { manualAt, manualHref } from '../base/manual.ts';
import { hrefOf } from '../places.ts';
import { Article, List } from './Read.tsx';
import { pageOf } from './index.ts';

function Alone(): JSX.Element {
  const [id, turn] = useState(() => manualAt(location.pathname) ?? ''),
    page = pageOf(id),
    act = page?.act,
    room = innerWidth < 600 ? act?.phone : act?.desktop;
  const to = useCallback((next: string) => {
    history.pushState(null, '', manualHref(next));
    turn(next);
  }, []);
  useEffect(() => {
    const back = (): void => turn(manualAt(location.pathname) ?? '');
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, []);
  useEffect(() => {
    document.title = `${page?.title ?? 'Manual'} · INTAFACED`;
    document.querySelector('.mn-alone')?.scrollTo(0, 0);
  }, [page]);
  return (
    <div className={`manual mn-alone${page ? '' : ' mn-all'}`}>
      <header>
        <a
          href={manualHref()}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            to('');
          }}
        >
          INTAFACED <span>Manual</span>
        </a>
        <a href="/">Open the app</a>
      </header>
      <div className="mn-page">
        <List to={to} on={id} />
        {page ? (
          <Article
            page={page}
            to={to}
            act={
              // What only the desk has is no way on for a phone, and words for Search stand in no address.
              act && room && !room.deskSearch ? (
                <a className="mn-act" href={hrefOf(room)}>
                  {act.words}
                </a>
              ) : undefined
            }
          />
        ) : (
          <div>
            <h1>{id ? 'There is no such page' : 'Manual'}</h1>
            <p className="mn-opens">Short pages on how the app works. In the app, type a word into Search and its page comes up.</p>
          </div>
        )}
      </div>
    </div>
  );
}
export function openAlone(): void {
  const element = document.getElementById('root');
  if (!element) throw new Error('Customer root element is missing');
  createRoot(element).render(<Alone />);
}
