import { lazy, Suspense, useState, type JSX } from 'react';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import './payday.css';

const History = lazy(() => import('./history.tsx'));

export function Payday({ inline = false }: { inline?: boolean }): JSX.Element | null {
  const plug = usePlug();
  const scope = useKnown(plug.noticeScope);
  const [show, set] = useState(false);
  if (!plug.readPayHistory && !plug.payFills) return null;
  const label = (
    <>
      <strong>Pay yourself</strong>
      <span>Would rent be covered? ›</span>
    </>
  );
  if (inline)
    return (
      <details className="pd-inline" onToggle={(e) => set(e.currentTarget.open)}>
        <summary className="pd-start">{label}</summary>
        {show ? (
          <Suspense fallback={<span>Opening payday…</span>}>
            <History key={scope} inline close={() => set(false)} />
          </Suspense>
        ) : null}
      </details>
    );
  return (
    <>
      <button type="button" className="pd-start" aria-haspopup="dialog" onClick={() => set(true)}>
        {label}
      </button>
      {show ? (
        <Suspense fallback={<span>Opening payday…</span>}>
          <History key={scope} close={() => set(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
