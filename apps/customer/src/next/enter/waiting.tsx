/** The page while our server doesn't answer, such as in the seconds the beta takes a new version. It goes by itself. */
import { useEffect, useSyncExternalStore, type JSX } from 'react';
import { Mark } from '../ui/columns/mark.tsx';
import './waiting.css';

function watchLine(changed: () => void): () => void {
  addEventListener('online', changed);
  addEventListener('offline', changed);
  return () => {
    removeEventListener('online', changed);
    removeEventListener('offline', changed);
  };
}

export function Waiting({ askNow }: { askNow(): void }): JSX.Element {
  const line = useSyncExternalStore(watchLine, () => navigator.onLine);
  useEffect(() => {
    addEventListener('online', askNow);
    return () => removeEventListener('online', askNow);
  }, [askNow]);
  return (
    <main className="waiting">
      <Mark />
      <div role="status">
        <h1>{line ? 'Reconnecting' : 'You are offline'}</h1>
        <p>{line ? 'Our server is not answering for a moment.' : 'This device has no connection right now.'} The app opens by itself.</p>
      </div>
      <button type="button" onClick={askNow}>
        Try now
      </button>
    </main>
  );
}
