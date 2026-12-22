import { useState } from 'react';
import { readDraft, writeDraft } from './ticket-draft';

export const BEFORE_WALLET = 'before-wallet';

interface OrderPlace {
  readonly venue: { readonly id: string };
  readonly symbol: string;
}

export const draftPlace = ({ venue, symbol }: OrderPlace) => `${venue.id}:${symbol}`;

export function carryDraftTo(owner: string, order: OrderPlace): void {
  const place = draftPlace(order);
  const typed = readDraft(BEFORE_WALLET, place);
  if (typed === null) return;
  writeDraft(owner, place, typed);
  writeDraft(BEFORE_WALLET, place, null);
}

export function useOrderTypedBeforeWallet(owner: string, order: OrderPlace): void {
  useState(() => carryDraftTo(owner, order));
}
