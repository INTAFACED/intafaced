import type { ApiClient } from '../../../shared/api';
import type { Store } from '../store';

/** The card and till never sign a wallet request. Only borrow what they use. */
export interface CheckoutDeps {
  api: () => ApiClient;
  userId: Pick<Store<string | null>, 'read' | 'watch'>;
  address: Pick<Store<string | null>, 'read'>;
  again: (...keys: string[]) => void;
  moved: () => void;
  alone: <T>(address: string, work: () => Promise<T>) => Promise<{ done: T } | null>;
}
