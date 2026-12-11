import { ChevronDown } from 'lucide-react';
import { deskCopy } from './copy';
import { Field, Menu } from '@intafaced/ui/lit';
import { ListSelect } from '@intafaced/ui/lit/templates';
import { SPOT_TICKET_ORDER_TYPES } from '@intafaced/contracts/spot-order-types';
import type { OrderType } from './order-math';
import type { TypeReasonKey } from './order-type-access';
import { REFUSED_TAB_KEY, tifLabelKey, tifsFor, TYPE_TAB_KEY, UNSUPPORTED_TYPES, type Tif, type TifHelpKey } from './tif';

export function MoreOrderTypes({
  refused,
  regionReason,
}: {
  refused: ReadonlyMap<OrderType, TypeReasonKey>;
  regionReason?: string | null;
}) {
  const { t } = deskCopy.useCopy();
  return (
    <Menu
      size="sm"
      align="start"
      triggerLabel={t('More order types label')}
      label={
        <>
          {t('More order types')}
          <ChevronDown size={14} aria-hidden="true" />
        </>
      }
      items={[
        ...SPOT_TICKET_ORDER_TYPES.flatMap((kind) => {
          const reason = refused.get(kind);
          if (reason === undefined) return [];
          const text = reason === 'Type reason region' && regionReason ? regionReason : t(reason);
          return [{ kind, name: t(TYPE_TAB_KEY[kind]), reason: text }];
        }),
        ...UNSUPPORTED_TYPES.map((kind) => ({ kind, name: t(REFUSED_TAB_KEY[kind]), reason: t('Type reason trailing stop') })),
      ].map(({ kind, name, reason }) => ({
        key: kind,
        testId: `dk-type-off-${kind}`,
        label: (
          <span className="lt-stack-tight">
            <span data-testid="dk-type-name" className="lt-strong">
              {name}
            </span>
            <span data-testid="dk-type-reason" className="lt-note">
              {reason}
            </span>
          </span>
        ),
        disabled: true,
        onSelect: () => undefined,
      }))}
    />
  );
}

const SELF_TRADE = [
  ['cancel_maker', 'Self trade cancel maker'],
  ['cancel_taker', 'Self trade cancel taker'],
  ['cancel_both', 'Self trade cancel both'],
] as const;

export function SelfTradeSelect() {
  const { t } = deskCopy.useCopy();
  return (
    <div className="lt-field">
      <span className="lt-label" id="dk-stp-label">
        {t('Self trade')}
      </span>
      <ListSelect
        size="sm"
        className="lt-grow"
        labelledBy="dk-stp-label"
        describedBy="dk-stp-note"
        title={t('Self trade cancel maker help')}
        value="cancel_maker"
        options={SELF_TRADE.map(([mode, key]) => ({
          value: mode,
          label: t(key),
          disabled: mode !== 'cancel_maker',
          title: mode === 'cancel_maker' ? t('Self trade cancel maker help') : t('Self trade unavailable'),
        }))}
      />
      <span className="lt-note" id="dk-stp-note">
        {t('Self trade unavailable')}
      </span>
    </div>
  );
}

export function TagField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const { t } = deskCopy.useCopy();
  return (
    <Field
      className="lt-grow"
      title={t('Order tag help')}
      label={t('Order tag')}
      type="text"
      value={value}
      maxLength={16}
      placeholder={t('Order tag placeholder')}
      onChange={(event) => onChange(event.target.value)}
      aria-label={t('Order tag')}
    />
  );
}

export function TifSelect({ type, tif, onTif }: { type: OrderType; tif: Tif; onTif: (tif: Tif) => void }) {
  const { t } = deskCopy.useCopy();
  const options = tifsFor(type);
  const help = t(`${tifLabelKey(type, tif)} help` as TifHelpKey);
  return (
    <div className="lt-field">
      <span className="lt-label" id="lt-label">
        {t('Time in force')}
      </span>
      <ListSelect
        size="sm"
        className="lt-grow"
        labelledBy="lt-label"
        title={help}
        value={tif}
        onChange={(next) => (next !== tif ? onTif(next as Tif) : undefined)}
        options={options.map((option) => ({
          value: option,
          label: t(tifLabelKey(type, option)),
          title: t(`${tifLabelKey(type, option)} help` as TifHelpKey),
        }))}
      />
    </div>
  );
}
