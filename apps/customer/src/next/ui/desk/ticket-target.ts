import { seen } from '../../base/rest';
import { beside } from '../../base/windows';

/** A desk key addresses a market. Panel order cannot choose between two drafts, including on another screen. */
export function visibleTickets(market: string) {
  const forms = [...document.querySelectorAll<HTMLFormElement>('.workArea:not([data-shut]) form.orderForm')];
  for (const win of beside) {
    if (!win.closed) forms.push(...win.document.querySelectorAll<HTMLFormElement>('.deskWindow form.orderForm'));
  }
  const visible = forms.filter((form) => !form.closest('[inert]') && seen(form));
  const matching = visible.filter((form) => form.closest<HTMLElement>('.ticket')?.dataset.market === market);
  return { visible, matching };
}

/** What somebody touched, as an answer to "which ticket?". */
export interface TicketChoice {
  readonly seat: string;
  /** It opens a review or leaves the order. That is no answer: the ticket goes on as it stood when it was pressed. */
  readonly acts: boolean;
  /** This key presses what has the keyboard, and doesn't send the form. */
  clicks(key: string): boolean;
  /** The keyboard stands in a field of this ticket. */
  typing(): boolean;
}
/** The ticket for `market` that holds `target`, or null. A window of its own has its own `Element`, so none is asked for by name. */
export function ticketChoice(target: EventTarget | null, market: string, forWhat: 'price' | 'shortcut'): TicketChoice | null {
  const el = target as Partial<Element> | null,
    panel = el?.closest?.<HTMLElement>('.ticket'),
    form = panel?.querySelector<HTMLFormElement>('form.orderForm'),
    seat = form?.dataset.seat;
  if (!el?.closest || !form || !seat || panel?.dataset.market !== market) return null;
  const button = el.closest('button,a'),
    submits = !!button?.matches('[type=submit]');
  return {
    seat,
    acts:
      !!button &&
      (submits ||
        !form.contains(button) ||
        !!button.closest('.cta,.keptDraft,.nearExit,.orderForm>.chips:not([data-size-chips])') ||
        (forWhat === 'price' && !!button.closest('[data-size-chips]'))),
    clicks: (key) => (button ? key === ' ' || !submits : !!el.matches?.(key === ' ' ? '[type=checkbox],select' : 'select')),
    typing: () => {
      const at = form.ownerDocument.activeElement;
      return !!at && form.contains(at) && at.matches('input,select');
    },
  };
}
