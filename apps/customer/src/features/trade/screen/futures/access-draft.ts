import { useState } from 'react';
import { readDraft, writeDraft } from './ticket-draft';

export const BEFORE_WALLET = 'before-wallet';

export function carryDraftTo(owner: string, market: string): void {
  const typed = readDraft(BEFORE_WALLET, market);
  if (typed === null) return;
  writeDraft(owner, market, typed);
  writeDraft(BEFORE_WALLET, market, null);
}

export function useOrderTypedBeforeWallet(owner: string, market: string): void {
  useState(() => carryDraftTo(owner, market));
}
