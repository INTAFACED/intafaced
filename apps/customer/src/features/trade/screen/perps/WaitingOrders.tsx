import { useRef, useState } from 'react';
import { Button, useToastIfAny } from '@intafaced/ui/lit';
import { num } from '../../../../data/figures';
import { useNow } from '../../../../shared/outside';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import { useSession } from '../../../session';
import { deletePriceAlert, passWait, setPriceAlertActive, type WaitTry } from '../../../notifications';
import { behindSince, decidesAt, shownWaits, type WaitRow, type WaitState } from './wait-rows';
import { waitProofOf } from '../../venue/wait-proof';
import { useOpenWait, useWaits, useWaitTries } from './waits';
import { waitsCopy } from './waits-copy';
import { reloadVenueReads } from '../../venue/shared-read';
import { RowGone, useStillRows } from '../../venue/still-rows';

const CLOCK_MS = 15_000;

/** The orders that wait for the market, in the same list as the orders that rest at the exchange. */
export function WaitingOrders({ owner }: { owner: string }) {
  const { t } = waitsCopy.useCopy();
  const { api, userId } = useSession();
  const rows = shownWaits(useWaits(), useNow(CLOCK_MS), useWaitTries());
  const open = useOpenWait(owner);
  const toast = useToastIfAny();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const list = useRef<HTMLElement>(null);
  const still = useStillRows(list, rows, ({ row }) => row.id);
  if (!rows.length || userId === null) return null;
  const change = async (id: string, run: () => Promise<{ ok: boolean } | void>) => {
    setBusy(id);
    setFailed(false);
    const said = await run();
    setBusy(null);
    setFailed(said?.ok === false);
    reloadVenueReads(`desk-alerts:${userId}`);
  };
  /** The one clear no. Somebody else may have sent it in the meantime, and then that is said. */
  const pass = async ({ id, wait: { sentence } }: WaitRow) => {
    const said = await passWait(api, userId, id);
    if (said.ok) {
      const { answer, moved } = said.data.alert.wait ?? {};
      toast?.add({ title: moved ? t('Other exchange') : answer === 'opened' ? t('Answered before') : t('Passed said', { sentence }) });
    }
    return said;
  };
  const keysOf = (row: WaitRow, state: WaitState) => {
    const { id } = row;
    const { sentence } = row.wait;
    const key = (
      label: 'Stop' | 'Resume' | 'Remove' | 'Review' | 'Let it pass',
      name: string,
      press: () => void,
      tone: 'primary' | 'quiet' = 'quiet',
    ) => (
      <Button key={label} size="sm" tone={tone} aria-label={name} disabled={busy === id} onClick={press}>
        {t(label)}
      </Button>
    );
    const turn = (on: boolean) => void change(id, () => setPriceAlertActive(api, id, on, userId));
    if (state === 'unsure') return [];
    if (state === 'asks')
      return [
        key('Review', t('Review this', { sentence }), () => void change(id, () => open(id)), 'primary'),
        key('Let it pass', t('Pass this', { sentence }), () => void change(id, () => pass(row))),
      ];
    if (state === 'waiting') return [key('Stop', t('Stop this', { sentence }), () => turn(false))];
    return [
      key('Resume', t('Resume this', { sentence }), () => turn(true)),
      key('Remove', t('Remove this', { sentence }), () => void change(id, () => deletePriceAlert(api, id))),
    ];
  };
  return (
    <section aria-label={t('Waiting orders')} data-testid="waiting-orders" ref={list} {...still.list}>
      {still.says}
      <ul className="lt-rows">
        {still.rows.map((one) => {
          const { row, state, unsure } = one;
          const gone = still.isGone(one);
          return (
            <li key={row.id} {...(gone ? { 'data-gone': '' } : { 'data-testid': 'waiting-order', 'data-state': state })}>
              <div className="lt-lines">
                <q>{row.wait.sentence}</q>
                {gone ? <RowGone /> : unsure ? <Unsure wait={unsure} /> : <Facts row={row} state={state} />}
              </div>
              <div className="lt-actions">{keysOf(row, state)}</div>
            </li>
          );
        })}
      </ul>
      {failed ? <p role="alert">{t('Not changed')}</p> : null}
    </section>
  );
}

function Unsure({ wait }: { wait: WaitTry }) {
  const { t } = waitsCopy.useCopy();
  return (
    <span className="lt-hint" role="status">
      {t(waitProofOf(wait) ? 'Unsure' : 'Unsure alone')}
    </span>
  );
}

function Facts({ row, state }: { row: WaitRow; state: WaitState }) {
  const { t } = waitsCopy.useCopy();
  const { timeZone } = usePreferences();
  const now = useNow(CLOCK_MS);
  const when = (at: string | number) => stamp(at, timeZone);
  const { frame, fired } = row.wait;
  const next = decidesAt(row, now);
  const behind = state === 'waiting' ? behindSince(row, now) : null;
  const facts =
    state === 'asks' && fired
      ? [
          t('Happened', { when: when(fired.at), price: num.price(fired.price) }),
          ...(fired.late ? [t('Happened late', { from: when(fired.late.from), to: when(fired.late.to) })] : []),
          t('Not sent'),
        ]
      : [
          state === 'stopped'
            ? t('Stopped')
            : frame === null
              ? t('Watches the price')
              : next === null
                ? t('No candle left')
                : t('Decides at', { when: when(next) }),
          ...(row.expiresAt ? [t('Ends at', { when: when(row.expiresAt) })] : []),
          ...(state === 'waiting' ? [t('Asks first')] : []),
        ];
  return (
    <>
      <span className="lt-hint">{facts.join(' · ')}</span>
      {behind ? (
        <span className="lt-hint" role="status">
          {t('Behind', { since: when(behind) })}
        </span>
      ) : null}
    </>
  );
}
