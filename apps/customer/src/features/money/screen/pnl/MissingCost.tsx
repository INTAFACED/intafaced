import { useState } from 'react';
import { Fields, Key } from '@intafaced/ui/app';
import { TextField } from '@intafaced/ui/app';
import { moneyCopy } from '../copy';
import { refusalCopy, num } from '../deps';
import { lotsMissingCost, type LotBook, type LotBookLot, type MissingBasis } from '../pnl-model';
import type { BasisOutcome } from '../pnl-source';
import { dayIn, stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { Amount, Card } from './parts';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

const BASIS_REFUSAL: Record<string, 'Price invalid' | 'Note needed' | 'Day needed' | 'Basis ours' | 'Basis lot gone'> = {
  'tax.basis_price_unset': 'Price invalid',
  'tax.basis_price_invalid': 'Price invalid',
  'tax.basis_note_unset': 'Note needed',
  'tax.basis_date_unset': 'Day needed',
  'tax.basis_date_invalid': 'Day needed',
  'portfolio.basis_override_not_allowed': 'Basis ours',
  'tax.basis_lot_unknown': 'Basis lot gone',
};

export function basisRefusalWords(outcome: { code: string; unsure: boolean }, copy: Copy): string {
  if (outcome.unsure) return copy.t('Price unsure');
  const key = BASIS_REFUSAL[outcome.code];
  return key ? copy.t(key) : refusalCopy(outcome.code).title;
}

const PRICE = /^\d+(\.\d+)?$/;

function BasisForm({
  lot,
  onSave,
  copy,
}: {
  lot: LotBookLot;
  onSave: (input: { pricePerUnit: string; date: string; sourceNote: string }) => Promise<BasisOutcome>;
  copy: Copy;
}) {
  const { t } = copy;
  const [price, setPrice] = useState('');
  const { timeZone } = usePreferences();
  const [day, setDay] = useState(() => dayIn(lot.acquiredAt, timeZone));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const priceOk = PRICE.test(price.trim()) && /[1-9]/.test(price);

  async function save(form: HTMLElement) {
    if (busy) return;
    if (!priceOk) return setMessage(t('Price invalid'));
    if (note.trim() === '') return setMessage(t('Note needed'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > dayIn(new Date().toISOString(), timeZone)) return setMessage(t('Day needed'));
    setBusy(true);
    setMessage(null);
    const sheet = form.closest<HTMLElement>('.app-pnl-pane');
    const result = await onSave({ pricePerUnit: price.trim(), date: `${day}T00:00:00.000Z`, sourceNote: note.trim() });
    setBusy(false);
    if (result.ok) sheet?.focus();
    else setMessage(basisRefusalWords(result, copy));
  }

  return (
    <form
      data-testid="money-note-form"
      aria-label={t('Enter a cost for this lot')}
      onSubmit={(event) => {
        event.preventDefault();
        void save(event.currentTarget);
      }}
    >
      <p className="app-pline">{t('Basis our record')}</p>
      {lot.valuedAt !== null ? (
        <p className="app-pline">{t('Basis arrival hint', { value: `${lot.valuedAt.usd}`, market: lot.valuedAt.market })}</p>
      ) : null}
      <div className="app-pnl-row">
        <Fields>
          <TextField
            label={t('Price per coin', { asset: lot.assetId })}
            bad={price !== '' && !priceOk}
            inputMode="decimal"
            autoFocus
            autoComplete="off"
            value={price}
            aria-invalid={price !== '' && !priceOk ? true : undefined}
            onChange={(event) => {
              setPrice(event.target.value);
              setMessage(null);
            }}
          />
          <TextField
            label={t('Day acquired')}
            type="date"
            value={day}
            max={dayIn(new Date().toISOString(), timeZone)}
            onChange={(event) => {
              setDay(event.target.value);
              setMessage(null);
            }}
          />
          <TextField
            label={t('Price note')}
            type="text"
            maxLength={200}
            autoComplete="off"
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              setMessage(null);
            }}
          />
        </Fields>
      </div>
      <div className="app-pnl-row">
        <Key variant="grey" type="submit" disabled={busy}>
          {t('Save price')}
        </Key>
        <p className="app-pline" role="status">
          {message ?? ''}
        </p>
      </div>
    </form>
  );
}

export function MissingCost({
  book,
  missing,
  hidden,
  copy,
  onSave,
}: {
  book: LotBook;
  missing: MissingBasis;
  hidden: boolean;
  copy: Copy;
  onSave: (input: { lotId: string; pricePerUnit: string; date: string; sourceNote: string }) => Promise<BasisOutcome>;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const [open, setOpen] = useState<string | null>(null);
  const masked = (qty: string) => (hidden ? '••••' : num.exact(qty));
  const lots = lotsMissingCost(missing);
  const noLot = missing.items.filter((item) => item.kind === 'disposal' && item.lotId === null);
  if (lots.length === 0 && noLot.length === 0) return null;
  return (
    <Card id="missing-cost" label={t('Missing cost')}>
      <p data-testid="money-note" className="app-pline">
        {t('Missing cost lead')}
      </p>
      <ul className="app-rows">
        {lots.map((item) => {
          const lot = book.lots.find((row) => row.id === item.lotId);
          const sales = missing.items.filter((other) => other.kind === 'disposal' && other.lotId === item.lotId);
          return (
            <li key={item.lotId} data-missing-lot={item.lotId} className="app-ruled">
              <p className="app-pline app-pline--ruled">
                <b>{item.assetId}</b>{' '}
                {lot
                  ? t('Missing lot line', {
                      source: t(
                        lot.source === 'deposit' ? 'Source deposit' : lot.source === 'reward' ? 'Source reward' : 'Source other_in',
                      ),
                      time: stamp(lot.acquiredAt, timeZone),
                    })
                  : null}{' '}
                <Amount value={`${num.exact(item.qty)} ${item.assetId}`} hidden={hidden} /> {t('Missing lot left')}
              </p>
              {sales.map((sale, index) => (
                <p key={`${sale.saleTxId}:${index}`} data-testid="money-note" className="app-pline" data-effect="unknown-share">
                  {t('Unknown share', { qty: `${masked(sale.qty)} ${sale.assetId}` })}
                </p>
              ))}
              {lot ? (
                open === lot.id ? (
                  <BasisForm lot={lot} copy={copy} onSave={(input) => onSave({ lotId: lot.id, ...input })} />
                ) : (
                  <div className="app-pnl-row">
                    <Key variant="line" onClick={() => setOpen(lot.id)}>
                      {t('Enter a cost')}
                    </Key>
                  </div>
                )
              ) : null}
            </li>
          );
        })}
        {noLot.map((item, index) => (
          <li key={`no-lot:${item.saleTxId}:${item.assetId}:${index}`} data-effect="no-lot" className="app-ruled">
            <p className="app-pline app-pline--ruled">{t('Missing cost no lot', { qty: `${masked(item.qty)} ${item.assetId}` })}</p>
          </li>
        ))}
      </ul>
      <p data-testid="money-note" className="app-pline">
        {t('Missing cost rule')}
      </p>
    </Card>
  );
}
