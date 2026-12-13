import { useCallback, useRef, useState } from 'react';
import { displayAmount } from '../../../../shared/money';
import { outcomeText, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { exitLinesCopy } from './exit-lines-copy';
import { refusalOf, useExitSigner, useSignPrepared } from './VenueProtect';
import { protectionClientId } from './venue-protect-logic';
import type { SessionSigning } from '../../venue/session-signer';

export type BreakevenNote = { tone: 'good' | 'bad'; text: string; code: string | null };

export type BreakevenPlace = 'row' | 'chart';

const MOST_CALLS = 3;

export function useBreakeven(owner: string, onChanged: () => void, signing?: SessionSigning | null) {
  const { t } = exitLinesCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner, signing);
  const connected = useWhenConnected(owner);
  const exitSigner = useExitSigner(owner, signing);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ owner: string; place: BreakevenPlace; symbol: string; note: BreakevenNote } | null>(null);
  const working = useRef(false);
  const counter = useRef(0);

  const run = useCallback(
    async (symbol: string, place: BreakevenPlace) => {
      if (working.current) return;
      const setNote = (note: BreakevenNote) => setSaid({ owner, place, symbol, note });
      working.current = true;
      setBusy(true);
      setSaid(null);
      try {
        const chosen = exitSigner();
        if ('refusal' in chosen) return setNote({ tone: 'bad', text: chosen.refusal.message, code: chosen.refusal.code });
        const clientOrderId = protectionClientId(Date.now(), counter.current++);
        for (let call = 0; call < MOST_CALLS; call += 1) {
          const answer = await connected(() => venue.breakeven({ owner, symbol, clientOrderId, signer: chosen.signer }));
          if (!answer.ok)
            return setNote({ tone: 'bad', text: t('Breakeven refused', { detail: answer.message }), code: answer.code ?? null });
          for (const step of answer.data.steps) {
            const refused = refusalOf(await sign(step), (r) => outcomeText(v, r));
            if (refused) return setNote({ tone: 'bad', text: refused.message, code: refused.code });
          }
          if (answer.data.next === 'done') {
            return setNote({
              tone: 'good',
              text: t('Breakeven done', {
                price: displayAmount(answer.data.triggerPrice),
                entry: displayAmount(answer.data.entryPrice),
                bps: displayAmount(answer.data.closeFeeBps),
              }),
              code: null,
            });
          }
        }
        setNote({ tone: 'bad', text: t('Breakeven not finished', { count: String(MOST_CALLS) }), code: null });
      } catch {
        setNote({ tone: 'bad', text: t('No answer'), code: null });
      } finally {
        working.current = false;
        setBusy(false);
        onChanged();
      }
    },
    [exitSigner, venue, owner, connected, sign, t, v, onChanged],
  );
  const noteAt = (place: BreakevenPlace, symbol: string) =>
    said && said.owner === owner && said.place === place && said.symbol === symbol ? said.note : null;
  return { run, busy, noteAt };
}
