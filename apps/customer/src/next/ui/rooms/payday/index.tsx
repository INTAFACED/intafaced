import { lazy, Suspense, useState, type JSX } from 'react';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import './payday.css';

const History = lazy(() => import('./history.tsx'));

export function PaydaySheet({ close }: { close(): void }): JSX.Element {
  const scope = useKnown(usePlug().noticeScope);
  return (
    <Suspense fallback={<span>Opening payday…</span>}>
      <History key={scope} close={close} />
    </Suspense>
  );
}

export function Payday({ open }: { open?: () => void }): JSX.Element | null {
  const plug = usePlug();

  const [show, set] = useState(false);
  if (!plug.readPayHistory && !plug.payFills) return null;
  return (
    <>
      <button type="button" className="pd-start" aria-haspopup="dialog" onClick={open ?? (() => set(true))}>
        <strong>Pay yourself</strong>
        <span>Would rent be covered? ›</span>
      </button>
      {show ? <PaydaySheet close={() => set(false)} /> : null}
    </>
  );
}
