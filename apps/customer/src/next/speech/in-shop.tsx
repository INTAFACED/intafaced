/** What belongs to the dollar shop but opens somewhere else in the app: it speaks the language of this device, and only Spanish loads anything for it. */
import { lazy, Suspense, type JSX, type ReactNode } from 'react';
import { useLang } from './lang.ts';

const Speaks = lazy(() => import('./speaks.tsx').then((m) => ({ default: m.Speaks })));
export const InShop = ({ is, children }: { is: boolean; children: ReactNode }): JSX.Element =>
  useLang() === 'es' && is ? (
    <Suspense fallback={null}>
      <Speaks>{children}</Speaks>
    </Suspense>
  ) : (
    <>{children}</>
  );
