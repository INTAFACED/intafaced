import { useEventListener } from '../../../../shared/outside';
import type { AlertCondition, PriceAlert } from '../../../notifications';
import { askedToOpen } from './popover';

export type AlertNear = { left: number; right: number; top: number; bottom: number; under: boolean };
export type AlertDraft = {
  symbol?: string;
  price?: string;
  condition?: AlertCondition;
  copyOf?: PriceAlert;
};
export type AlertDialogState = { near?: AlertNear } & (({ mode: 'create' } & AlertDraft) | { mode: 'edit'; alert: PriceAlert });

export function pressedInPanel(): AlertNear | undefined {
  const key = document.activeElement;
  if (!key?.closest('.pd-panel')) return undefined;
  const { left, right, top, bottom } = key.getBoundingClientRect();
  return right > left ? { left, right, top, bottom, under: key.closest('header') !== null } : undefined;
}

const FORM_ASKED = 'desk-alert-form';
const asks = new EventTarget();

function ask(state: AlertDialogState): boolean {
  const asked = new CustomEvent<AlertDialogState>(FORM_ASKED, { detail: state, cancelable: true });
  asks.dispatchEvent(asked);
  return asked.defaultPrevented;
}

export const openDeskAlert = (draft: AlertDraft = {}): boolean => ask({ mode: 'create', near: pressedInPanel(), ...draft });
export const editDeskAlert = (alert: PriceAlert): boolean => ask({ mode: 'edit', alert, near: pressedInPanel() });

export const useAlertFormAsked = (open: (state: AlertDialogState) => void) =>
  useEventListener<CustomEvent<AlertDialogState>>(asks, FORM_ASKED, (asked) => {
    asked.preventDefault();
    open(asked.detail);
  });

let closeNotice: (() => void) | null = null;

export const keepSavedNotice = (close: () => void) => {
  closeNotice = close;
};
export const closeSavedNotice = () => {
  closeNotice?.();
  closeNotice = null;
};

export function alertAskedInAddress(): AlertDialogState | null {
  if (!askedToOpen('alert')) return null;
  const asked = new URLSearchParams(location.search);
  return { mode: 'create', symbol: asked.get('symbol') ?? undefined, price: asked.get('price') ?? undefined };
}
