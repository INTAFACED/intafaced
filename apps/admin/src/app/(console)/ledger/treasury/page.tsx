import Link from 'next/link';
import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { readBuilderFeeRecon } from '@/lib/ledger/builder-fee-recon';
import { readPartnerPayInRecon } from '@/lib/ledger/partner-pay-in-recon';
import { CsvButton } from '@/components/csv-button';
import {
  builderFeeCsv,
  GAP_WORDS,
  LINE_WORDS,
  posterWords,
  reconPeriod,
  TOTALS_UNKNOWN_WORDS,
  VERDICT_WORDS,
  type BuilderFeeReconVenue,
  type BuilderFeeReconVerdict,
} from '@/lib/ledger/builder-fee-recon-parse';
import {
  PARTNER_LINE_WORDS,
  PARTNER_VERDICT_WORDS,
  type PartnerPayInReconSide,
  type PartnerPayInReconVerdict,
} from '@/lib/ledger/partner-pay-in-recon-parse';
import '@/components/desk.css';

export const dynamic = 'force-dynamic';

const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;

function PosterLine({ venue }: { venue: Extract<BuilderFeeReconVenue, { state: 'read' }> }) {
  const words = posterWords(venue.poster, new Date());
  return (
    <p data-testid="builder-fee-poster" data-state={words.stop ? 'stopped' : venue.poster.lastCompleteAt ? 'ran' : 'none'}>
      {words.complete}
      {words.stop ? (
        <>
          {' '}
          <span role="alert" data-testid="builder-fee-poster-stop">
            {words.stop}
          </span>
        </>
      ) : null}
    </p>
  );
}

const VERDICT_STATE: Readonly<Record<BuilderFeeReconVerdict, string>> = {
  matched: 'green',
  break: 'break',
  nothing_to_compare: 'nothing-to-compare',
  totals_unknown: 'unknown',
};

function VenueTotals({ venue }: { venue: Extract<BuilderFeeReconVenue, { state: 'read' }> }) {
  const t = venue.venueTotals;
  if (t.state === 'unknown') {
    return (
      <p data-testid="builder-fee-venue-totals" data-state="unknown">
        The venue&apos;s own totals for our builder address are not known: {TOTALS_UNKNOWN_WORDS[t.reason]}. Nothing is shown as zero.
      </p>
    );
  }
  const green = t.rows.every((r) => r.earnedMatched && r.owedMatched);
  return (
    <div data-testid="builder-fee-venue-totals" data-state={green ? 'green' : 'break'} data-builder={t.builder}>
      <p>
        The ledger&apos;s whole book at this venue against the venue&apos;s own figures for our builder address {t.builder}, read{' '}
        {when(t.asOf)}.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Asset</th>
            <th scope="col">The ledger records as earned</th>
            <th scope="col">The venue&apos;s own earned total</th>
            <th scope="col">The ledger says the venue owes</th>
            <th scope="col">The venue&apos;s own unclaimed figure</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {t.rows.length === 0 ? (
            <tr>
              <td colSpan={6}>Neither the venue nor the ledger holds a builder fee for our address.</td>
            </tr>
          ) : (
            t.rows.map((r) => (
              <tr key={r.assetId} data-asset={r.assetId} data-state={r.earnedMatched && r.owedMatched ? 'green' : 'break'}>
                <td>{r.assetId}</td>
                <td>{r.ledgerEarned}</td>
                <td>{r.venueEarned}</td>
                <td>{r.ledgerOwed}</td>
                <td>{r.venueUnclaimed}</td>
                <td>
                  {r.earnedMatched && r.owedMatched
                    ? 'Matched'
                    : !r.earnedMatched
                      ? "Break: the ledger's earned total and the venue's differ"
                      : "Break: what the ledger says is owed and the venue's unclaimed figure differ"}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function Venue({ venue, from, to }: { venue: BuilderFeeReconVenue; from: string; to: string }) {
  if (venue.state === 'unknown') {
    return (
      <section className="dk-panel" data-testid="builder-fee-venue" data-state="unknown">
        <h2>{venue.displayName ?? 'Venue'}: not known</h2>
        <p>The venue could not be read, so its builder fees are not known ({venue.code}). Nothing is shown as zero.</p>
      </section>
    );
  }
  return (
    <section className="dk-panel" data-testid="builder-fee-venue" data-venue-id={venue.venueId} data-state={VERDICT_STATE[venue.verdict]}>
      <h2>
        {venue.displayName} {venue.test ? <span data-testid="builder-fee-test">TEST</span> : null}
      </h2>
      <p data-testid="builder-fee-verdict">
        {VERDICT_WORDS[venue.verdict]} Venue id {venue.venueId}, read {when(venue.asOf)}.
      </p>
      <p data-testid="builder-fee-compared" data-compared={venue.compared} data-read-through={venue.asOf}>
        {venue.compared} {venue.compared === 1 ? 'fill' : 'fills'} compared, read through {when(venue.asOf)}.
      </p>
      <PosterLine venue={venue} />
      <table data-testid="builder-fee-totals">
        <thead>
          <tr>
            <th scope="col">Asset</th>
            <th scope="col">The venue reports</th>
            <th scope="col">The ledger records as earned</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {venue.totals.length === 0 ? (
            <tr>
              <td colSpan={4}>No builder fees in this period.</td>
            </tr>
          ) : (
            venue.totals.map((t) => (
              <tr key={t.assetId} data-state={t.matched ? 'green' : 'break'}>
                <td>{t.assetId}</td>
                <td>{t.venueTotal}</td>
                <td>{t.ledgerTotal}</td>
                <td>{t.matched ? 'Matched' : 'Break'}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      <VenueTotals venue={venue} />
      <table data-testid="builder-fee-lines">
        <thead>
          <tr>
            <th scope="col">Filled</th>
            <th scope="col">Venue fill id</th>
            <th scope="col">Account</th>
            <th scope="col">Asset</th>
            <th scope="col">Venue</th>
            <th scope="col">Ledger</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {venue.lines.map((l) => (
            <tr key={`${l.venueAccount}:${l.fillId}`} data-fill-id={l.fillId} data-venue-account={l.venueAccount} data-state={l.status}>
              <td>{when(l.filledAt)}</td>
              <td>{l.fillId}</td>
              <td>{l.userId ?? 'not known'}</td>
              <td>{l.assetId}</td>
              <td>{l.venueAmount ?? 'none'}</td>
              <td>
                {l.ledgerAmount ?? 'none'}
                {l.ledgerAssetId && l.ledgerAssetId !== l.assetId ? ` ${l.ledgerAssetId}` : ''}
              </td>
              <td>
                {LINE_WORDS[l.status]}
                {l.refusalCode ? ` (${l.refusalCode})` : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Owed by {venue.displayName}</h3>
      <div data-testid="builder-fee-owed">
        <p>
          Builder fees the ledger records as earned at this venue and not yet received from it, now (not only this period). Payouts are not
          read from the venue yet: the payout model is the owner&apos;s decision, so until it is set every fee earned stays owed.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Asset</th>
              <th scope="col">Owed by the venue</th>
            </tr>
          </thead>
          <tbody>
            {venue.owed.length === 0 ? (
              <tr>
                <td colSpan={2}>Nothing is owed: the ledger records no builder fee earned here and not received.</td>
              </tr>
            ) : (
              venue.owed.map((o) => (
                <tr key={o.assetId} data-asset={o.assetId} data-state={o.state}>
                  <td>{o.assetId}</td>
                  <td>
                    {o.state === 'owed' ? o.amount : `${o.amount.replace(/^-/, '')} received above what was earned: a break for a person`}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {venue.missedParts.length > 0 ? (
        <>
          <h3>Owed to leaders of partner desks</h3>
          <div data-testid="builder-fee-missed-parts">
            <p>
              On these fills the order went out without the leader&apos;s part, because the partner desks could not be asked at that moment.
              The venue credited it to us, so it is in our books and owed to the leader (only this period).
            </p>
            <table>
              <thead>
                <tr>
                  <th scope="col">Leader</th>
                  <th scope="col">Asset</th>
                  <th scope="col">Owed</th>
                  <th scope="col">Fills</th>
                </tr>
              </thead>
              <tbody>
                {venue.missedParts.map((part) => (
                  <tr key={`${part.address} ${part.assetId}`}>
                    <td>{part.address}</td>
                    <td>{part.assetId}</td>
                    <td>{part.amount}</td>
                    <td>{part.fills}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
      <h3>Routed volume</h3>
      <div
        data-testid="builder-fee-volume"
        data-state={
          venue.volume.length === 0 && venue.volumeGaps.length === 0
            ? 'nothing_to_compare'
            : venue.volume.every((v) => v.matched) && venue.volumeGaps.length === 0
              ? 'green'
              : 'gap'
        }
      >
        <p>
          The volume of the period&apos;s fills on orders we routed with our builder fee, against the builder fee the venue charged on them.
          A fee charged on a fill we did not route is not routed volume: it is listed as a gap. The fee a fill should carry is its
          order&apos;s rate on the venue&apos;s fee basis.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Fee asset</th>
              <th scope="col">Fills</th>
              <th scope="col">Volume</th>
              <th scope="col">Builder fee at the order rates</th>
              <th scope="col">Builder fee the venue charged</th>
              <th scope="col">Gap</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>
            {venue.volume.length === 0 ? (
              <tr>
                <td colSpan={7}>No routed volume in this period.</td>
              </tr>
            ) : (
              venue.volume.map((v) => (
                <tr key={`${v.assetId}-${v.quoteAsset}`} data-asset={v.assetId} data-state={v.matched ? 'green' : 'gap'}>
                  <td>{v.assetId}</td>
                  <td>{v.fills}</td>
                  <td>
                    {v.volume} {v.quoteAsset}
                  </td>
                  <td>{v.expectedFee}</td>
                  <td>{v.chargedFee}</td>
                  <td>{v.gap}</td>
                  <td>{v.matched ? 'No gap' : 'Gap'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        {venue.volumeGaps.length > 0 ? (
          <table data-testid="builder-fee-volume-gaps">
            <thead>
              <tr>
                <th scope="col">Venue fill id</th>
                <th scope="col">Symbol</th>
                <th scope="col">Volume</th>
                <th scope="col">Order rate (bps)</th>
                <th scope="col">Expected</th>
                <th scope="col">Charged</th>
                <th scope="col">Gap</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {venue.volumeGaps.map((g) => (
                <tr key={g.fillId} data-fill-id={g.fillId} data-reason={g.reason}>
                  <td>{g.fillId}</td>
                  <td>{g.symbol}</td>
                  <td>{g.volume}</td>
                  <td>{g.feeBps ?? 'none'}</td>
                  <td>{g.expectedFee ?? 'not known'}</td>
                  <td>{g.chargedFee}</td>
                  <td>{g.gap === null ? 'not known' : `${g.gap} ${g.assetId}`}</td>
                  <td>{GAP_WORDS[g.reason]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
      <h3>Export</h3>
      <p data-testid="builder-fee-export">
        One row per builder-fee transaction the ledger holds for this period&apos;s fills, as the ledger records it.{' '}
        <CsvButton
          csv={builderFeeCsv(venue.venueId, venue.ledgerRecords, new Date().toISOString(), venue.asOf, { from, to })}
          filename={`builder-fees-${venue.venueId}-${from.slice(0, 10)}-${to.slice(0, 10)}.csv`}
          count={venue.ledgerRecords.length}
        />
      </p>
    </section>
  );
}

const PARTNER_VERDICT_STATE: Readonly<Record<PartnerPayInReconVerdict, string>> = {
  matched: 'green',
  break: 'break',
  nothing_to_compare: 'nothing-to-compare',
};

function PartnerRecon({ partner }: { partner: PartnerPayInReconSide }) {
  if (partner.state === 'unknown') {
    return (
      <section className="dk-panel" data-testid="partner-recon" data-state="unknown">
        <h2>
          {partner.displayName ?? 'Partner pay-in recon'}: not known{' '}
          {partner.test ? <span data-testid="partner-recon-test">TEST</span> : null}
        </h2>
        <p data-testid="partner-recon-verdict">
          The partner could not be read, so its pay-ins are not known ({partner.code}). Nothing is shown as zero.
        </p>
      </section>
    );
  }
  return (
    <section
      className="dk-panel"
      data-testid="partner-recon"
      data-partner-id={partner.partnerId}
      data-state={PARTNER_VERDICT_STATE[partner.verdict]}
    >
      <h2>
        Partner pay-in recon: {partner.displayName} {partner.test ? <span data-testid="partner-recon-test">TEST</span> : null}
      </h2>
      <p data-testid="partner-recon-verdict">
        {PARTNER_VERDICT_WORDS[partner.verdict]} Partner id {partner.partnerId}, read {when(partner.asOf)}.
      </p>
      <p data-testid="partner-recon-compared" data-compared={partner.compared} data-read-through={partner.asOf}>
        {partner.compared} {partner.compared === 1 ? 'pay-in' : 'pay-ins'} compared, read through {when(partner.asOf)}.
      </p>
      <table data-testid="partner-recon-totals">
        <thead>
          <tr>
            <th scope="col">Asset</th>
            <th scope="col">Our record</th>
            <th scope="col">The partner reports</th>
            <th scope="col">Difference</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {partner.totals.length === 0 ? (
            <tr>
              <td colSpan={5}>No partner pay-ins in this period.</td>
            </tr>
          ) : (
            partner.totals.map((t) => (
              <tr key={t.assetId} data-asset={t.assetId} data-state={t.matched ? 'green' : 'break'}>
                <td>{t.assetId}</td>
                <td>{t.appTotal}</td>
                <td>{t.partnerTotal}</td>
                <td>{t.difference}</td>
                <td>{t.matched ? 'Matched' : 'Break'}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      <table data-testid="partner-recon-lines">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Pay-in key</th>
            <th scope="col">Account</th>
            <th scope="col">Asset</th>
            <th scope="col">Our record</th>
            <th scope="col">Partner</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {partner.lines.map((l) => (
            <tr key={l.key} data-pay-in-key={l.key} data-state={l.status}>
              <td>{when(l.at)}</td>
              <td>{l.key}</td>
              <td>{l.userId}</td>
              <td>{l.assetId}</td>
              <td>{l.appAmount ?? 'none'}</td>
              <td>
                {l.partnerAmount ?? 'none'}
                {l.partnerAssetId && l.partnerAssetId !== l.assetId ? ` ${l.partnerAssetId}` : ''}
              </td>
              <td>{PARTNER_LINE_WORDS[l.status]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default async function TreasuryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  requireModulePage('ledger');
  const { session, config } = await requireFounderPage();
  const params = await searchParams;
  const period = reconPeriod(params.from, params.to, new Date());
  const [recon, partnerRecon] = await Promise.all([
    readBuilderFeeRecon({ session, config }, period.from, period.to),
    readPartnerPayInRecon({ session, config }, period.from, period.to),
  ]);
  return (
    <main className="dk-stack" data-testid="treasury-page">
      <p>
        <Link href="/ledger">Ledger ops</Link>
      </p>
      <h1>Builder-fee recon</h1>
      <p>
        The builder fees each venue reports on our users&apos; fills, against the builder fees the ledger records as earned, beside our
        confirmed partner pay-ins against the partner&apos;s own book. Read only: a break is listed for a person to look at, and nothing is
        posted to make the two agree.
      </p>
      <form method="get" className="dk-row">
        <div className="adm-field">
          <label htmlFor="tr-from-utc">From (UTC)</label>
          <input id="tr-from-utc" className="adm-input" name="from" defaultValue={period.from} />
        </div>
        <div className="adm-field">
          <label htmlFor="tr-to-utc">To (UTC)</label>
          <input id="tr-to-utc" className="adm-input" name="to" defaultValue={period.to} />
        </div>
        <button type="submit" className="adm-btn">
          Open recon
        </button>
      </form>
      <p data-testid="builder-fee-period">
        Period {when(period.from)} to {when(period.to)}
        {recon.kind === 'ok' && recon.data.periodOpen ? ' (still open: fills may still arrive)' : ''}.
      </p>
      {recon.kind === 'ok' ? (
        recon.data.venues.map((v, i) => <Venue key={v.venueId ?? `unknown-${i}`} venue={v} from={period.from} to={period.to} />)
      ) : (
        <p role="alert" data-testid="builder-fee-refused">
          The recon could not be read: {recon.kind === 'refused' ? `${recon.message} (${recon.code})` : recon.message}
        </p>
      )}
      {partnerRecon.kind === 'ok' ? (
        <PartnerRecon partner={partnerRecon.data.partner} />
      ) : (
        <p role="alert" data-testid="partner-recon-refused">
          The partner pay-in recon could not be read:{' '}
          {partnerRecon.kind === 'refused' ? `${partnerRecon.message} (${partnerRecon.code})` : partnerRecon.message}
        </p>
      )}
    </main>
  );
}
