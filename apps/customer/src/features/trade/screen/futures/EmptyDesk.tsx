import { Button, ButtonLink } from '@intafaced/ui/lit';
import { DecimalInput, ListSelect } from '@intafaced/ui/lit/templates';
import { deskCopy } from './desk-copy';

const none = () => undefined;

export function EmptyContract() {
  const { t } = deskCopy.useCopy();
  const why = t('Empty desk reason');
  return (
    <section data-testid="futures-empty-desk" aria-label={t('Contract')} className="lt-row">
      <ListSelect disabled label={t('Choose a contract')} options={[]} value="" placeholder={t('No contract')} />
      <span className="lt-note">{why}</span>
    </section>
  );
}

export function EmptyChart() {
  const { t } = deskCopy.useCopy();
  return (
    <section aria-label={t('Chart')} className="lt-panel">
      <p className="lt-strong">{t('Chart')}</p>
      <p className="lt-note">{t('Empty desk reason')}</p>
    </section>
  );
}

const BOOK_ROWS = [0, 1, 2, 3, 4, 5] as const;

export function EmptyBook() {
  const { t } = deskCopy.useCopy();
  return (
    <section aria-label={t('Order book')} className="lt-panel">
      <h2 className="lt-panel-title">{t('Order book')}</h2>
      <div className="lt-stack-tight lt-tight lt-note">
        <span className="lt-cols-2">
          <span>{t('Price')}</span>
          <span className="lt-end">{t('Size')}</span>
        </span>
        {BOOK_ROWS.map((row) => (
          <span key={row} className="lt-cols-2" aria-hidden="true">
            <span>—</span>
            <span className="lt-end">—</span>
          </span>
        ))}
      </div>
      <p className="lt-note">{t('Empty desk reason')}</p>
    </section>
  );
}

export function EmptyTicket({ why: reason, signIn = false }: { why?: string; signIn?: boolean } = {}) {
  const { t } = deskCopy.useCopy();
  const why = reason ?? t('Empty desk reason');
  return (
    <aside aria-label={t('Ticket')} className="lt-panel">
      <div className="lt-cols-2">
        <Button tone="secondary" disabled>
          {t('Long')}
        </Button>
        <Button tone="secondary" disabled>
          {t('Short')}
        </Button>
      </div>
      <DecimalInput label={t('Size')} hint={why} value="" precision={2} onValueChange={none} disabled />
      <DecimalInput label={t('Leverage')} hint={why} value="" precision={2} onValueChange={none} unit="x" disabled />
      <DecimalInput label={t('Take profit')} hint={why} value="" precision={2} onValueChange={none} disabled />
      <DecimalInput label={t('Stop loss')} hint={why} value="" precision={2} onValueChange={none} disabled />
      {signIn ? (
        <ButtonLink tone="primary" href="/login">
          {t('Sign in to trade')}
        </ButtonLink>
      ) : (
        <Button tone="primary" disabled>
          {t('Open position')}
        </Button>
      )}
      <p className="lt-note">{why}</p>
    </aside>
  );
}
