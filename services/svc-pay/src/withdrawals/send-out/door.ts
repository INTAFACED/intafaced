import type { Sql } from 'postgres';
import type { BankSendDestinationPort, BankSendDestinationState } from '@intafaced/contracts';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { bankSendDestinationInputSchema } from '@intafaced/contracts/bank-send-destination';
import { parseAmount, type Amount } from '@intafaced/ledger-client';
import { PayError, type PayErrorCode } from '../../payment-service.js';
import { WithdrawalQuoteError } from '../quotes/errors.js';
import { signerFor, type WithdrawSignerPosture } from './signer-posture.js';

export interface SendOutDoorDeps {
  readonly signer: WithdrawSignerPosture;
  readonly settleDepth: number | null;
  readonly destinations: BankSendDestinationPort;
}

export interface SendOutAsk {
  readonly userId: string;
  readonly assetId: string;
  readonly rail: string;
  readonly networkId?: string | null;
  readonly quoteRef?: string | null;
  readonly destination: { readonly kind: string; readonly ref: string };
}

const DESTINATION_REFUSALS: Record<Exclude<BankSendDestinationState, 'ready'>, { code: PayErrorCode; message: string }> = {
  not_saved: {
    code: 'pay.withdrawal_destination_not_saved',
    message: 'That address is not in your address book for this asset; nothing is sent to it',
  },
  other_network: {
    code: 'pay.withdrawal_destination_network_mismatch',
    message: 'That address is saved for another network; sending it on this one is refused',
  },
  approval_pending: {
    code: 'pay.withdrawal_destination_unapproved',
    message: 'That address has not been approved yet; approve it from the link we emailed',
  },
  cooling: { code: 'pay.withdrawal_destination_cooling', message: 'That address is still in its cooling-off period' },
  cooling_unset: {
    code: 'pay.withdrawal_destination_cooling_unset',
    message: 'No cooling-off period is published for new addresses, so none can be sent to yet',
  },
  locked: { code: 'pay.withdrawal_destination_locked', message: 'Your security lock is on; nothing can be sent while it holds' },
  blocked: { code: 'pay.withdrawal_destination_blocked', message: 'That saved address cannot be used' },
};

export class SendOutDoor {
  constructor(private readonly deps: SendOutDoorDeps) {}

  get settleDepth(): number | null {
    return this.deps.settleDepth;
  }

  assertSigner(ask: SendOutAsk): void {
    if (signerFor(this.deps.signer, ask.rail, ask.networkId) === null) {
      const networkId = ask.networkId ?? null;
      throw new PayError(
        networkId
          ? `No custody signer is set up for network "${networkId}", so this withdrawal was refused before anything was held`
          : 'A send out of the platform names its network, and no custody signer is set up for this one; nothing was held',
        'pay.wallet_withdraw_unavailable',
        { networkId, rail: ask.rail },
      );
    }
    if (this.deps.settleDepth === null) {
      throw new PayError(
        'No confirmation depth is published for a send out of the platform, so this withdrawal was refused before anything was held',
        'pay.withdraw_confirmations_unset',
        { networkId: ask.networkId ?? null },
      );
    }
    if (!ask.quoteRef) {
      throw new WithdrawalQuoteError('withdrawal_quote.required', 'a send out of the platform needs the fee quote it was shown');
    }
  }

  async assertDestination(ask: SendOutAsk): Promise<void> {
    const question = { userId: ask.userId, assetId: asAssetId(ask.assetId), network: ask.networkId ?? '', ref: ask.destination.ref };
    const answer = bankSendDestinationInputSchema.safeParse(question).success
      ? await this.deps.destinations.check(question)
      : ({ state: 'not_saved', destinationId: null, coolingOffEndsAt: null } as const);
    if (answer.state === 'ready') return;
    if (answer.state === 'unavailable') {
      throw new PayError('The address book could not be read, so nothing was sent', 'pay.withdrawal_destination_unavailable');
    }
    const refusal = DESTINATION_REFUSALS[answer.state];
    throw new PayError(refusal.message, refusal.code, {
      networkId: ask.networkId ?? null,
      ...(answer.state === 'cooling' ? { coolingOffEndsAt: answer.coolingOffEndsAt } : {}),
    });
  }
}

export interface QuotedSendTerms {
  readonly userId: string;
  readonly clientRef: string;
  readonly assetId: string;
  readonly networkId: string;
  readonly amount: Amount;
  readonly quoteRef: string;
}

interface QuoteRow {
  id: string;
  asset_id: string;
  network_id: string;
  amount: string;
  fee_mode: string;
  fee_total: string;
  total_debit: string;
  expires_at: Date;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function acceptQuoteForSend(tx: Sql, terms: QuotedSendTerms, at: Date): Promise<{ fee: Amount; totalDebit: Amount }> {
  const notFound = () => new WithdrawalQuoteError('withdrawal_quote.not_found', `no quote ${terms.quoteRef} for this account`);
  if (!GUID.test(terms.userId)) throw notFound();
  const [quote] = await tx<QuoteRow[]>`
    SELECT id, asset_id, network_id, amount::text AS amount, fee_mode, fee_total::text AS fee_total,
           total_debit::text AS total_debit, expires_at
      FROM pay.withdrawal_quotes
     WHERE user_id = ${terms.userId}::uuid AND quote_ref = ${terms.quoteRef}
       FOR UPDATE`;
  if (!quote) throw notFound();
  if (quote.asset_id !== terms.assetId || quote.network_id !== terms.networkId || parseAmount(quote.amount) !== terms.amount) {
    throw new WithdrawalQuoteError(
      'withdrawal_quote.terms_differ',
      `quote ${terms.quoteRef} is for other terms than this withdrawal; get the fee for this one`,
    );
  }
  if (quote.fee_mode !== 'on_top') {
    throw new WithdrawalQuoteError(
      'withdrawal_quote.fee_mode_unsupported',
      'this quote takes its fee out of the amount, which a send does not carry yet; nothing was held',
    );
  }
  const fee = parseAmount(quote.fee_total);
  const totalDebit = parseAmount(quote.total_debit);
  if (totalDebit !== terms.amount + fee) {
    throw new WithdrawalQuoteError('withdrawal_quote.terms_differ', `quote ${terms.quoteRef} does not add up; get the fee again`);
  }
  const decide = async (): Promise<'mine' | 'free'> => {
    const [accepted] = await tx<Array<{ client_ref: string }>>`
      SELECT client_ref FROM pay.withdrawal_quote_acceptances WHERE quote_id = ${quote.id}`;
    if (accepted) {
      if (accepted.client_ref === terms.clientRef) return 'mine';
      throw new WithdrawalQuoteError('withdrawal_quote.already_used', `quote ${terms.quoteRef} was used by another withdrawal`);
    }
    const [taken] = await tx<Array<{ quote_id: string }>>`
      SELECT quote_id FROM pay.withdrawal_quote_acceptances
       WHERE user_id = ${terms.userId}::uuid AND client_ref = ${terms.clientRef}`;
    if (taken) {
      throw new WithdrawalQuoteError(
        'withdrawal_quote.client_ref_taken',
        `client reference ${terms.clientRef} already accepted another quote`,
      );
    }
    return 'free';
  };
  if ((await decide()) === 'mine') return { fee, totalDebit };
  if (at.getTime() >= quote.expires_at.getTime()) {
    throw new WithdrawalQuoteError('withdrawal_quote.expired', `quote ${terms.quoteRef} has expired; get the fee again`);
  }
  const inserted = await tx<Array<{ quote_id: string }>>`
    INSERT INTO pay.withdrawal_quote_acceptances (quote_id, user_id, client_ref, accepted_at)
    VALUES (${quote.id}, ${terms.userId}, ${terms.clientRef}, ${at})
    ON CONFLICT DO NOTHING
    RETURNING quote_id`;
  if (inserted.length === 0 && (await decide()) !== 'mine') {
    throw new WithdrawalQuoteError('withdrawal_quote.already_used', `quote ${terms.quoteRef} was used by another withdrawal`);
  }
  return { fee, totalDebit };
}
