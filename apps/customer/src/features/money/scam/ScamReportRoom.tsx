// volt-room: /bank/safety/scam
import { useState, type FormEvent } from 'react';
import { Button } from '@intafaced/ui/lit';
import { FlowTemplate, SelectField, TextAreaField, TextField } from '@intafaced/ui/lit/templates';
import { asAssetId } from '@intafaced/contracts/asset-id';
import type { SupportScamContact, SupportScamWhen } from '@intafaced/contracts/support-safety';
import { useSession } from '../../session';
import { safetyCopy, type SafetyCopyKey } from '../safety-copy';
import { Acknowledgement, EarlierAcknowledgements, safetyState, useMyAcknowledgements, useSafetySend, sendScamReport } from '../safety-ack';

/**
 * Report a scam (BK-safe-02, J-bank-18 #3), on the flow template. `support.safety.reportScam` checks with the bank that
 * the person sent the transfer named (after sending money; before, there is none to name), then makes one request in the scam category with a case note for the desk, and
 * acknowledges it once. The transfer is the report's key: the same transfer reported again shows the same
 * acknowledgement. A transfer link can open the form on that transfer (`?transfer=<id>`).
 */

const WHEN: readonly [SupportScamWhen, Extract<SafetyCopyKey, `scamWhen${string}`>][] = [
  ['after_sending', 'scamWhenAfter'],
  ['before_sending', 'scamWhenBefore'],
];
const CONTACT: readonly [SupportScamContact, Extract<SafetyCopyKey, `contact${string}`>][] = [
  ['phone_call', 'contactPhone'],
  ['text_message', 'contactText'],
  ['email', 'contactEmail'],
  ['social_media', 'contactSocial'],
  ['messaging_app', 'contactMessaging'],
  ['in_person', 'contactInPerson'],
  ['other', 'contactOther'],
];
const AMOUNT = /^\d{1,18}(\.\d{1,18})?$/;
const TRANSFER = /^[A-Za-z0-9._:-]{8,64}$/;

const transferFromUrl = () => {
  const id = new URLSearchParams(window.location.search).get('transfer')?.trim() ?? '';
  return TRANSFER.test(id) ? id : '';
};

export function ScamReportRoom() {
  const { t } = safetyCopy.useCopy();
  const { userId } = useSession();
  const [when, setWhen] = useState<SupportScamWhen>('after_sending');
  const [amount, setAmount] = useState('');
  const [assetId, setAssetId] = useState('USDT');
  const [transferId, setTransferId] = useState(transferFromUrl);
  const [contactedBy, setContactedBy] = useState<SupportScamContact>('phone_call');
  const [details, setDetails] = useState('');
  const { send, busy, sent, refusal } = useSafetySend('scam', sendScamReport);
  const earlier = useMyAcknowledgements('scam', sent?.id ?? null);
  const asset = assetId.trim().toUpperCase();
  const sentMoney = when === 'after_sending';
  const ready =
    AMOUNT.test(amount.trim()) &&
    /[1-9]/.test(amount) &&
    /^[A-Z0-9]{2,16}$/.test(asset) &&
    (!sentMoney || TRANSFER.test(transferId.trim()));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    const ok = await send({
      when,
      amount: amount.trim(),
      assetId: asAssetId(asset),
      ...(sentMoney ? { transferId: transferId.trim() } : {}),
      contactedBy,
      ...(details.trim() ? { details: details.trim() } : {}),
    });
    if (ok) setDetails('');
  }

  return (
    <FlowTemplate
      title={t('scamTitle')}
      description={t('scamDescription')}
      state={safetyState(Boolean(userId), refusal, t, '/bank/safety/scam')}
      step={
        <div>
          {sent ? <Acknowledgement ack={sent} title={t('scamReceived')} live /> : null}
          <form aria-label={t('scamTitle')} onSubmit={(e) => void submit(e)}>
            <SelectField
              label={t('scamWhenLabel')}
              name="when"
              value={when}
              onChange={(value) => setWhen(value as SupportScamWhen)}
              options={WHEN.map(([value, key]) => ({ value, label: t(key) }))}
            />
            <TextField
              label={t('scamAmountLabel')}
              name="amount"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={setAmount}
            />
            <TextField label={t('scamAssetLabel')} name="asset" autoComplete="off" maxLength={16} value={assetId} onChange={setAssetId} />
            {sentMoney ? (
              <TextField
                id="scam-transfer"
                label={t('scamTransferLabel')}
                hint={t('scamTransferHint')}
                name="transfer"
                autoComplete="off"
                maxLength={64}
                value={transferId}
                onChange={setTransferId}
              />
            ) : null}
            <SelectField
              label={t('scamContactLabel')}
              name="contactedBy"
              value={contactedBy}
              onChange={(value) => setContactedBy(value as SupportScamContact)}
              options={CONTACT.map(([value, key]) => ({ value, label: t(key) }))}
            />
            <TextAreaField label={t('scamDetailsLabel')} name="details" value={details} maxLength={5000} rows={5} onChange={setDetails} />
            <Button type="submit" tone="primary" aria-busy={busy || undefined} disabled={busy || !ready}>
              {t('sendScamReport')}
            </Button>
          </form>
        </div>
      }
      summary={
        <div>
          <h2>{t('scamSummaryTitle')}</h2>
          <p>{t('scamSummaryStop')}</p>
          <p>{t('scamSummaryNever')}</p>
          <p>{t('scamSummaryOnce')}</p>
          <p>
            <a className="lt-link" href="/help/mule-policy">
              {t('mulePolicyLink')}
            </a>
          </p>
          {userId ? (
            <EarlierAcknowledgements kind="scam" heading={t('yourScamReports')} none={t('noScamReports')} resource={earlier.resource} />
          ) : null}
        </div>
      }
    />
  );
}
