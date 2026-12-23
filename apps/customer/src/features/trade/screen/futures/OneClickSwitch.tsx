import type { ReactNode } from 'react';
import { PERP_ONE_CLICK_MAX_QUOTE } from '@intafaced/contracts/trade-instant-preferences';
import { Button, Switch } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { displayAmount } from '../../../../shared/money';
import { flowCopy } from '../desk/order-flow-copy';
import { useInstantSwitch, type InstantControl } from '../desk/use-instant-switch';
import { oneClickCopy } from './one-click-copy';

const WAITS = { session: 'Waits for session', fee: 'Waits for fee', limits: 'Waits for limits' } as const;

/** Stands right above the key while the switch is on. `waits`: what still opens every review. */
export function OneClickSays({ waits }: { waits: keyof typeof WAITS | null }) {
  const { t } = oneClickCopy.useCopy();
  return (
    <p className="lt-note" role="status" data-testid="venue-one-click-says">
      {waits ? t(WAITS[waits]) : t('One-click on')}
    </p>
  );
}

export function OneClickSwitch({
  oneClick,
  children,
}: {
  oneClick: InstantControl;
  /** What shares its row, so that the switch takes no height from the ticket. */
  children: ReactNode;
}) {
  const { t } = oneClickCopy.useCopy();
  const said = flowCopy.useCopy().t;
  const { asking, saving, note, press, accept, keepOff } = useInstantSwitch(oneClick);
  if (oneClick.state.status === 'signed-out') return children;
  const max = displayAmount(PERP_ONE_CLICK_MAX_QUOTE);
  const line = note ?? (oneClick.state.status === 'failed' ? said('Instant unreadable') : null);
  const row = (
    <div className={children ? 'lt-row' : 'xd-switch-row'}>
      <span aria-hidden="true">{t('One-click')}</span>
      <Switch
        label={t('One-click trading')}
        checked={oneClick.on}
        disabled={oneClick.state.status !== 'ready' || saving}
        onChange={press}
      />
    </div>
  );
  return (
    <div data-testid="venue-one-click" data-on={oneClick.on ? 'true' : 'false'}>
      {children ? (
        <div className="lt-row lt-row-between">
          {children}
          {row}
        </div>
      ) : (
        row
      )}
      {line === null ? null : (
        <p className={note ? 'lt-note lt-note-bad' : 'lt-note'} role={note ? 'alert' : 'status'}>
          {line}
        </p>
      )}
      {asking ? (
        <Sheet
          open
          role="alertdialog"
          title={t('Turn on title')}
          description={t('Turn on says', { max })}
          testId="venue-one-click-ask"
          onClose={keepOff}
          footer={
            <>
              <Button tone="secondary" size="md" disabled={saving} onClick={keepOff}>
                {t('Keep it off')}
              </Button>
              <Button tone="primary" size="md" busy={saving} onClick={accept}>
                {t('Turn it on')}
              </Button>
            </>
          }
        >
          {null}
        </Sheet>
      ) : null}
    </div>
  );
}
