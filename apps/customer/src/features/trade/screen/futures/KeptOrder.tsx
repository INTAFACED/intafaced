import { useRef } from 'react';
import { useToastIfAny } from '@intafaced/ui/lit';
import { useWhenSet } from '../../../../shared/outside';
import { deskName } from '../../venue/desk-name';
import { draftPlace } from './access-draft';
import { readDraft, type TicketDraft } from './ticket-draft';
import { futuresVenueCopy } from './venue-copy';

const typedIn = ({ size, value, share, risk, price, triggerPrice, takeProfit, stopLoss, label, ladderDraft }: TicketDraft): string =>
  [size, value, share, risk, price, triggerPrice, takeProfit.text, stopLoss.text, label, ...Object.values(ladderDraft)].join('');

/** The market a person was on. A market that is opened by its address builds the desk anew, so the desk can't remember it. */
let here: string | null = null;

/** Each market keeps the order a person began there. Whoever goes to another market finds that one's ticket empty, so this says where theirs is. */
export function KeptOrder({ owner, venue, symbol }: { owner: string; venue: { readonly id: string }; symbol: string }) {
  const { t } = futuresVenueCopy.useCopy();
  const toasts = useToastIfAny();
  const said = useRef<string | undefined>(undefined);
  useWhenSet(symbol, (now) => {
    const left = here;
    here = now;
    if (left === null || left === now) return;
    if (said.current) toasts?.close(said.current);
    said.current = undefined;
    const draft = readDraft(owner, draftPlace({ venue, symbol: left }));
    if (draft === null || typedIn(draft) === '') return;
    const name = { symbol: deskName(left) };
    said.current = toasts?.add({ title: t('Order kept', name), description: t('Order kept how', name) });
  });
  return null;
}
