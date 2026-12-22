import { useCallback, useRef, useState } from 'react';
import { displayAmount } from '../../../../shared/money';
import { outcomeText, useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { exitLinesCopy } from './exit-lines-copy';
import { runExitMove } from './exit-move-steps';
import type { HeldExit } from './use-held-exit';
import { mayPass, refusalOf, useExitSigner, useSignPrepared } from './VenueProtect';
import { protectionClientId } from './venue-protect-logic';
import type { SessionSigning } from '../../venue/session-signer';

export type BreakevenNote = { tone: 'good' | 'bad'; text: string; code: string | null; held?: HeldExit };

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
        const end = await runExitMove<{ message: string; code: string | null }>(MOST_CALLS, async () => {
          const answer = await connected(() => venue.breakeven({ owner, symbol, clientOrderId, signer: chosen.signer }));
          if (!answer.ok) return { kind: 'refused', refusal: { message: answer.message, code: answer.code ?? null }, again: true };
          for (const step of answer.data.steps) {
            const result = await sign(step);
            const refused = refusalOf(result, (r) => outcomeText(v, r));
            if (refused) return { kind: 'refused', refusal: refused, again: mayPass(result) };
          }
          if (answer.data.next !== 'done') return { kind: 'more', placed: answer.data.steps.some((step) => step.does === 'place_stop') };
          setNote({
            tone: 'good',
            text: t('Breakeven done', {
              price: displayAmount(answer.data.triggerPrice),
              entry: displayAmount(answer.data.entryPrice),
              bps: displayAmount(answer.data.closeFeeBps),
            }),
            code: null,
            held: { symbol, role: 'stop_loss', price: answer.data.triggerPrice },
          });
          return { kind: 'done' };
        });
        if (end.kind === 'refused') {
          const { message: detail, code } = end.refusal;
          setNote({ tone: 'bad', text: t(end.placed ? 'Breakeven both rest' : 'Breakeven refused', { detail }), code });
        }
        if (end.kind === 'unfinished')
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
