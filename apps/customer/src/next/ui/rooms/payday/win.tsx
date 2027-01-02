import { lazy, Suspense, type JSX } from 'react';
import { useOpen, usePlug } from '../../columns/kit.tsx';

const Receipt = lazy(() => import('./win-receipt.tsx'));
export function Win({ open }: { open?: (id: string) => void }): JSX.Element | null {
  const plug = usePlug();
  const beside = useOpen();
  if (plug.mode !== 'practice' || plug.borrowed || !plug.payPlan || !plug.money) return null;
  return (
    <Suspense fallback={null}>
      <Receipt plan={plug.payPlan} money={plug.money} spend={plug.spend} open={open ?? ((id) => beside('', { k: 'move', id }))} />
    </Suspense>
  );
}
