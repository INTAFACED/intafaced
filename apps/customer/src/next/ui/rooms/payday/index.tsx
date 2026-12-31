import { lazy, Suspense, useState, type JSX } from 'react';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import './payday.css';

const History = lazy(() => import('./history.tsx'));

export function Payday(): JSX.Element | null {
  const plug = usePlug();
  const scope = useKnown(plug.noticeScope);
  const [show, set] = useState(false);
  if (!plug.readPayHistory && !plug.seen?.activity) return null;
  return (
    <>
      <button type="button" className="pd-start" aria-haspopup="dialog" onClick={() => set(true)}>
        <strong>Pay yourself</strong>
        <span>Would rent be covered? ›</span>
      </button>
      {show ? (
        <Suspense fallback={<span>Opening payday…</span>}>
          <History key={scope} close={() => set(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
