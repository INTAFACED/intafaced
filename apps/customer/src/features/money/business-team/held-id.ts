import { useState } from 'react';

const OUTCOME_UNKNOWN = new Set(['bank.partner_reply_lost', 'bank.partner_unavailable', 'bank.ledger_outcome_unknown']);

function bankAnswered(out: { ok: true } | { ok: false; code?: string | undefined }): boolean {
  if (out.ok) return true;
  return typeof out.code === 'string' && out.code.startsWith('bank.') && !OUTCOME_UNKNOWN.has(out.code);
}

type Out = { ok: true } | { ok: false; code?: string | undefined };

function nextHeldId(current: string, out: Out, mint: () => string): string {
  return bankAnswered(out) ? mint() : current;
}

export type HeldId = { readonly id: string; settle: (out: { ok: true } | { ok: false; code?: string | undefined }) => void };

export function useHeldId(mint: () => string = () => crypto.randomUUID()): HeldId {
  const [id, setId] = useState(mint);
  return {
    id,
    settle: (out) => setId((current) => nextHeldId(current, out, mint)),
  };
}
