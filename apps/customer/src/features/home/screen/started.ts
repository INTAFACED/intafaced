import { isHiddenPath } from './deps';
import { HOME_LINKS } from './links';

export type StepId = 'register' | 'secure' | 'deposit' | 'trade' | 'alert';

export type StepStatus = 'done' | 'todo' | 'checking' | 'unknown';

export interface Step {
  id: StepId;
  status: StepStatus;
  href: string;
}

const STEP_ORDER: readonly StepId[] = ['register', 'secure', 'deposit', 'trade', 'alert'];

export const securityStatus = (passkeys: number): StepStatus => (passkeys > 0 ? 'done' : 'todo');

export const alertStatus = (alerts: ReadonlyArray<{ kind: string; status: string }>): StepStatus =>
  alerts.some((alert) => alert.kind === 'price' && alert.status !== 'cancelled') ? 'done' : 'todo';

export type VenueAccounts =
  | { state: 'loading' }
  | { state: 'unread' }
  | { state: 'read'; accounts: ReadonlyArray<{ balances: ReadonlyArray<{ total: string }> } | null> };

const holdsMoney = (total: string): boolean => /^[0-9]+(\.[0-9]+)?$/.test(total) && /[1-9]/.test(total);

export function depositStatus(venue: VenueAccounts): StepStatus {
  if (venue.state === 'loading') return 'checking';
  if (venue.state === 'unread') return 'unknown';
  if (venue.accounts.some((account) => account?.balances.some((balance) => holdsMoney(balance.total)))) return 'done';
  return venue.accounts.some((account) => account === null) ? 'unknown' : 'todo';
}

export type EverRead = 'loading' | 'failed' | 'found' | 'none';

export type VenueTrades = { state: 'loading' } | { state: 'unread' } | { state: 'read'; accounts: ReadonlyArray<boolean | null> };

export function tradeStatus(history: EverRead, venue: VenueTrades): StepStatus {
  if (history === 'found' || (venue.state === 'read' && venue.accounts.some((traded) => traded === true))) return 'done';
  if (history === 'loading' || venue.state === 'loading') return 'checking';
  if (history === 'failed' || venue.state === 'unread' || venue.accounts.some((traded) => traded === null)) return 'unknown';
  return 'todo';
}

export function buildSteps(statuses: Record<StepId, StepStatus>): Step[] {
  const hrefs: Record<StepId, string> = {
    register: HOME_LINKS.account,
    secure: HOME_LINKS.security,
    deposit: isHiddenPath(HOME_LINKS.deposit) ? HOME_LINKS.fundVenue : HOME_LINKS.deposit,
    trade: HOME_LINKS.firstTrade,
    alert: HOME_LINKS.priceAlert,
  };
  return STEP_ORDER.map((id) => ({ id, status: statuses[id], href: hrefs[id] }));
}

export function nextStep(steps: readonly Step[]): Step | undefined {
  const deposit = steps.find((step) => step.id === 'deposit');
  const funded = !deposit || deposit.status === 'done';
  const open = (step: Step) => step.status === 'todo' && (step.id !== 'trade' || funded);
  return steps.find(open) ?? steps.find((step) => step.status === 'unknown');
}

export interface Progress {
  done: number;
  total: number;
  complete: boolean;
  settled: boolean;
}

export function progress(steps: readonly Step[]): Progress {
  const done = steps.filter((step) => step.status === 'done').length;
  return {
    done,
    total: steps.length,
    complete: steps.length > 0 && done === steps.length,
    settled: steps.every((step) => step.status !== 'checking'),
  };
}

export const dismissKey = (userId: string): string => `intafaced.customer.home.started.v1:${userId}`;

export function readDismissed(userId: string | null, storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  if (!userId || !storage) return false;
  try {
    return storage.getItem(dismissKey(userId)) === 'dismissed';
  } catch {
    return false;
  }
}

export function writeDismissed(userId: string | null, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  if (!userId || !storage) return;
  try {
    storage.setItem(dismissKey(userId), 'dismissed');
  } catch {}
}

export const lastOpenKey = (userId: string): string => `intafaced.customer.home.started.open.v1:${userId}`;

export function readLastOpen(userId: string | null, storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  if (!userId || !storage) return true;
  try {
    return storage.getItem(lastOpenKey(userId)) !== 'closed';
  } catch {
    return true;
  }
}

export function writeLastOpen(userId: string | null, open: boolean, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  if (!userId || !storage) return;
  try {
    storage.setItem(lastOpenKey(userId), open ? 'open' : 'closed');
  } catch {}
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
