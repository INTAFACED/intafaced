import { P2P } from './P2P';
import { payCopy } from './copy';
import './pay.css';

export function PayRoutes({ path }: { path: string }) {
  const { languageFor } = payCopy.useCopy();
  return (
    <div lang={languageFor('pay')} style={{ display: 'contents' }}>
      <P2P key={path} path={path} />
    </div>
  );
}
