import { PERP_ONE_CLICK_MAX_QUOTE } from '@intafaced/contracts/trade-instant-preferences';
import { Button, Switch } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { displayAmount } from '../../../../shared/money';
import { flowCopy } from '../desk/order-flow-copy';
import { useInstantSwitch, type InstantControl } from '../desk/use-instant-switch';
import { oneClickCopy } from './one-click-copy';

const WAITS = { session: 'Waits for session', fee: 'Waits for fee', limits: 'Waits for limits' } as const;

/** `waits`: what still opens every review although the switch is on. */
export function OneClickSwitch({ oneClick, waits }: { oneClick: InstantControl; waits: keyof typeof WAITS | null }) {
  const { t } = oneClickCopy.useCopy();
  const said = flowCopy.useCopy().t;
  const { asking, saving, note, press, accept, keepOff } = useInstantSwitch(oneClick);
  if (oneClick.state.status === 'signed-out') return null;
  const max = displayAmount(PERP_ONE_CLICK_MAX_QUOTE);
  const on = oneClick.on ? (waits ? t(WAITS[waits]) : t('One-click on', { max })) : null;
  const line = note ?? (oneClick.state.status === 'failed' ? said('Instant unreadable') : on);
  return (
    <div data-testid="venue-one-click" data-on={oneClick.on ? 'true' : 'false'}>
      <div className="xd-switch-row">
        <span aria-hidden="true">{t('One-click trading')}</span>
        <Switch
          label={t('One-click trading')}
          checked={oneClick.on}
          disabled={oneClick.state.status !== 'ready' || saving}
          onChange={press}
        />
      </div>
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
