import { useAppProduct } from '@intafaced/ui/product';
import { useSummit } from './summit-context';

export function useOnDesk(): boolean {
  const desktop = useAppProduct() === 'desktop';
  return useSummit() || desktop;
}
