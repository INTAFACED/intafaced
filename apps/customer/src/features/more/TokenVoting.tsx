import { useState, type FormEvent } from 'react';
import { z } from 'zod';
import {
  tokenChoiceTallySchema,
  tokenPowerHistorySchema,
  tokenProposalPowerSchema,
  tokenVoteSchema,
  type TokenBallot,
  type TokenVotingType,
} from '@intafaced/contracts/token-governance';
import { TOKEN_CAST_VOTE, TOKEN_VOTE_MESSAGE, TOKEN_VOTING_POWER_HISTORY } from '@intafaced/contracts/token-procedures';
import { signTextWithBrowserWallet, useApi, useSession } from '../session';
import { useResource, type Resource } from '../../shared/resource';
import { decimalSchema, displayAmount } from '../../shared/money';
import type { ApiResult } from '../../shared/api';
import { usePreferences } from '../../shared/preferences';
import { Button, Checkbox, Field, Radio, Text } from '@intafaced/ui/lit';
import { Details, Limit } from './catalogue-parts';
import { EmptyNote, KitRead, ScrollTable } from './volt-parts';
import { tokenVotingCopy } from './token-voting-copy';

/**
 * MC-token-03 in the proposal pane: the voting power fixed when a proposal was created, its history, who may vote,
 * and the ballot for the voting types other than for/against/abstain. Every vote is signed by a wallet linked to the
 * account: the service builds the message (`voteMessage`), the browser's wallet signs it, and identity checks the signer.
 */

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
/** The last cast's answer. Held by the proposal panel, so the refresh that follows a cast does not erase it. */
export type BallotOutcome =
  { ok: true; weight: string } | { ok: false; failure: Refusal } | { ok: false; wallet: 'none' | 'rejected' | 'failed' } | null;
type T = ReturnType<typeof tokenVotingCopy.forLocale>['t'];

/** The service caps a history page at 200 and refuses a blank page size. */
const HISTORY_PAGE = 20;
const HISTORY_CAP = 200;

const iso = z.string().datetime({ offset: true });
export const powerSchema = tokenProposalPowerSchema.extend({
  power: decimalSchema,
  takenAt: iso.nullable(),
  rule: tokenProposalPowerSchema.shape.rule.extend({ minPower: decimalSchema.nullable() }),
});
export type ProposalPower = z.infer<typeof powerSchema>;
/** Read once per proposal view and shared, so the power, the ballot and the vote buttons agree. */
export interface PowerRead {
  resource: Resource<ProposalPower>;
  reload: () => void;
}
const historySchema = z.array(tokenPowerHistorySchema.element.extend({ takenAt: iso, power: decimalSchema }));
export const choiceTallySchema = tokenChoiceTallySchema.extend({
  totals: z.array(decimalSchema),
  abstainWeight: decimalSchema,
  participatingWeight: decimalSchema,
  rounds: z.array(z.array(decimalSchema)).nullable(),
});
type ChoiceTally = z.infer<typeof choiceTallySchema>;
type BallotWire = TokenBallot;
const castSchema = tokenVoteSchema.extend({
  weight: decimalSchema,
  castAt: iso,
  signedBy: z.string().regex(/^0x[0-9a-f]{40}$/),
});

export type VoteSigned =
  | { ok: true; message: string; signature: string }
  | { ok: false; wallet: 'none' | 'rejected' | 'failed' }
  | { ok: false; failure: Refusal };

/** Ask the service for this vote's exact message, then have the browser's wallet sign it. Nothing is cast here. */
export async function signVote(
  api: ReturnType<typeof useApi>,
  vote: { proposalId: string; choice?: 'for' | 'against' | 'abstain'; ballot?: BallotWire },
): Promise<VoteSigned> {
  const asked = await api.call(TOKEN_VOTE_MESSAGE, vote, { accept: (asked) => asked.message.length > 0 });
  if (!asked.ok) return { ok: false, failure: asked };
  const signed = await signTextWithBrowserWallet(asked.data.message);
  if (signed.status !== 'signed') return { ok: false, wallet: signed.status };
  return { ok: true, message: asked.data.message, signature: signed.signature };
}

function useWords(): T {
  const { language } = usePreferences();
  return tokenVotingCopy.forLocale(language).t;
}

function utc(at: string) {
  return new Date(at).toISOString().replace('T', ' · ').replace('Z', ' UTC');
}

function ruleWords(rule: z.infer<typeof powerSchema>['rule'], t: T, hide: boolean): string {
  if (rule.minPower !== null) return t('ruleMin', { min: hide ? t('hidden') : displayAmount(rule.minPower) });
  return rule.code === 'token.vote_rule_unset' ? t('ruleUnset') : t('ruleUnreadable');
}

/** The signed account's power on one proposal, who may vote, and its stored power over time. */
export function VotingPower({ power, version }: { power: PowerRead; version: number }) {
  const api = useApi(),
    { userId } = useSession(),
    t = useWords(),
    { hideBalances } = usePreferences();
  const [limit, setLimit] = useState(HISTORY_PAGE);
  const history = useResource(
    (signal) => api.call(TOKEN_VOTING_POWER_HISTORY, { limit }, { signal, accept: (rows) => historySchema.safeParse(rows).success }),
    `voting-power-history:${userId}:${limit}:${version}`,
  );
  return (
    <section className="lt-stack" aria-label={t('power')}>
      <Text as="h3" variant="label">
        {t('power')}
      </Text>
      <KitRead resource={power.resource} retry={power.reload}>
        {(p) => (
          <>
            <Details
              items={[
                [t('powerValue'), hideBalances ? t('hidden') : displayAmount(p.power)],
                [t('rule'), ruleWords(p.rule, t, hideBalances)],
              ]}
            />
            <p role="note" data-testid="voting-power-basis">
              {p.reason === null && p.takenAt
                ? t('fixedOn', { at: utc(p.takenAt) })
                : p.reason === 'not_measured'
                  ? t('notMeasured')
                  : t('noStake')}
            </p>
          </>
        )}
      </KitRead>
      <Text as="h4" variant="label">
        {t('history')}
      </Text>
      <KitRead resource={history.resource} retry={history.reload}>
        {(rows) =>
          rows.length === 0 ? (
            <EmptyNote title={t('historyEmpty')} />
          ) : (
            <>
              <p className="lt-muted">{t('historyNote')}</p>
              <ScrollTable label={t('history')} headers={[t('hProposal'), t('hFixed'), t('hPower')]}>
                {rows.map((row) => (
                  <tr key={row.proposalId} data-proposal-id={row.proposalId}>
                    <td lang={row.title ? 'und' : undefined}>{row.title ?? t('untitled')}</td>
                    <td>
                      <time dateTime={row.takenAt} lang="zxx">
                        {utc(row.takenAt)}
                      </time>
                    </td>
                    <td>{hideBalances ? t('hidden') : displayAmount(row.power)}</td>
                  </tr>
                ))}
              </ScrollTable>
              <Limit count={rows.length} limit={limit} cap={HISTORY_CAP} onChange={setLimit} />
            </>
          )
        }
      </KitRead>
    </section>
  );
}

/** Whole percent with up to two decimals, as basis points. Anything else is not a weight. */
function percentToBps(raw: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(raw.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

function bpsText(bps: number): string {
  const whole = Math.floor(bps / 100),
    rest = bps % 100;
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, '0').replace(/0$/, '')}`;
}

/**
 * The ballot a reader fills in, as the wire form. A split keeps every filled weight, even one that does not add up to
 * 100: the service is the one that refuses it, with its typed code.
 */
function ballotOf(
  type: TokenVotingType,
  choices: readonly string[],
  inputs: readonly string[],
  picked: ReadonlySet<number>,
): BallotWire | null {
  if (type === 'single_choice' || type === 'approval')
    return picked.size ? { kind: 'pick', choices: [...picked].sort((a, b) => a - b) } : null;
  if (type === 'ranked_choice') {
    const ranked = choices
      .map((_, index) => ({ index, rank: inputs[index]?.trim() ? Number(inputs[index]) : null }))
      .filter((entry): entry is { index: number; rank: number } => entry.rank !== null && Number.isFinite(entry.rank));
    return ranked.length
      ? { kind: 'pick', choices: ranked.sort((a, b) => a.rank - b.rank || a.index - b.index).map((entry) => entry.index) }
      : null;
  }
  const parts = choices.flatMap((_, index) => {
    const bps = percentToBps(inputs[index] ?? '');
    return bps ? [{ choice: index, bps }] : [];
  });
  return parts.length ? { kind: 'split', parts } : null;
}

function refusalWords(failure: Refusal, t: T): string {
  if (failure.reason === 'uncertain') return t('uncertain');
  switch (failure.code) {
    case 'token.ballot_invalid':
      return t('refusedBallot');
    case 'token.vote_rule_unset':
      return t('refusedRuleUnset');
    case 'token.vote_rule_not_met':
      return t('refusedRuleNotMet');
    case 'token.no_voting_weight':
      return t('refusedNoWeight');
    case 'token.already_voted':
      return t('refusedAlready');
    case 'token.signed_vote_unavailable':
      return t('refusedSigned');
    case 'token.vote_signature_required':
      return t('refusedSignatureRequired');
    case 'token.vote_signature_invalid':
      return t('refusedSignatureInvalid');
    case 'token.proposal_not_open':
    case 'token.proposal_window':
      return t('refusedClosed');
    default:
      return t('refusedOther', { message: failure.message });
  }
}

/** The ballot of an approval, weighted, quadratic, ranked or single-choice proposal. */
export function ChoiceBallot({
  proposalId,
  votingType,
  choices,
  open,
  power,
  outcome,
  onOutcome,
  onCast,
}: {
  proposalId: string;
  votingType: Exclude<TokenVotingType, 'basic'>;
  choices: readonly string[];
  open: boolean;
  power: PowerRead;
  outcome: BallotOutcome;
  onOutcome: (outcome: BallotOutcome) => void;
  onCast: () => void;
}) {
  const api = useApi(),
    { userId } = useSession(),
    t = useWords(),
    { hideBalances } = usePreferences();
  const [inputs, setInputs] = useState<string[]>(() => choices.map(() => ''));
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const split = votingType === 'weighted' || votingType === 'quadratic';
  const sum = split ? inputs.reduce((total, raw) => total + (percentToBps(raw) ?? 0), 0) : 0;
  const ballot = ballotOf(votingType, choices, inputs, picked);
  const [message, setMessage] = useState<string | null>(null);

  async function cast(wire: BallotWire) {
    setBusy(true);
    onOutcome(null);
    setMessage(null);
    const signed = await signVote(api, { proposalId, ballot: wire });
    if (!signed.ok) {
      setBusy(false);
      onOutcome(signed);
      return;
    }
    setMessage(signed.message);
    const result = await api.call(
      TOKEN_CAST_VOTE,
      { proposalId, ballot: wire, signature: signed.signature },
      { accept: (vote) => castSchema.safeParse(vote).success && vote.proposalId === proposalId && vote.userId === userId },
    );
    setBusy(false);
    onOutcome(result.ok ? { ok: true, weight: result.data.weight } : { ok: false, failure: result });
    if (result.ok || result.reason === 'uncertain') onCast();
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (ballot) void cast(ballot);
  }
  const intro =
    votingType === 'single_choice'
      ? t('pickOne')
      : votingType === 'approval'
        ? t('pickAny')
        : votingType === 'ranked_choice'
          ? t('rankChoices')
          : votingType === 'quadratic'
            ? t('splitQuadratic')
            : t('splitWeights');
  return (
    <form aria-label={t('ballot')} onSubmit={submit} className="lt-stack">
      <Text as="h3" variant="label">
        {t('ballot')}
      </Text>
      <p>
        {t('ballotIntro', { type: t(votingType) })} {intro}
      </p>
      <fieldset className="lt-group lt-stack" disabled={!open || busy}>
        <legend>{t(votingType)}</legend>
        {choices.map((choice, index) =>
          votingType === 'single_choice' ? (
            <Radio key={index} name={`ballot-${proposalId}`} checked={picked.has(index)} onSelect={() => setPicked(new Set([index]))}>
              <span lang="und">{choice}</span>
            </Radio>
          ) : votingType === 'approval' ? (
            <Checkbox
              key={index}
              name={`ballot-${proposalId}`}
              checked={picked.has(index)}
              onCheckedChange={(checked) =>
                setPicked((before) => {
                  const next = new Set(before);
                  if (checked) next.add(index);
                  else next.delete(index);
                  return next;
                })
              }
            >
              <span lang="und">{choice}</span>
            </Checkbox>
          ) : (
            <Field
              key={index}
              label={split ? t('weightOf', { choice }) : t('rankOf', { choice })}
              type="number"
              inputMode="decimal"
              min={split ? 0 : 1}
              max={split ? 100 : choices.length}
              step={split ? 0.01 : 1}
              value={inputs[index] ?? ''}
              onChange={(e) => setInputs((before) => before.map((value, at) => (at === index ? e.target.value : value)))}
            />
          ),
        )}
      </fieldset>
      {split && (
        <p role="status" data-testid="ballot-sum">
          {sum === 10_000 ? t('sum', { sum: bpsText(sum) }) : t('sumBad', { sum: bpsText(sum) })}
        </p>
      )}
      <section className="lt-stack" aria-label={t('message')}>
        <Text as="h4" variant="label">
          {t('message')}
        </Text>
        {message ? <pre lang="zxx">{message}</pre> : <p className="lt-muted">{t('messagePending')}</p>}
        <p className="lt-muted">{t('messageNote')}</p>
        <KitRead resource={power.resource} retry={power.reload}>
          {(p) =>
            p.signing.code ? (
              <p role="note" data-testid="signed-vote-reply">
                {t('signUnavailable', { code: p.signing.code })}
              </p>
            ) : null
          }
        </KitRead>
      </section>
      <div className="lt-actions">
        <Button tone="primary" type="submit" disabled={!open || busy || !ballot}>
          {t('sign')}
        </Button>
        <Button tone="secondary" disabled={!open || busy} onClick={() => void cast({ kind: 'abstain' })}>
          {t('abstain')}
        </Button>
      </div>
      {outcome?.ok && <p role="status">{t('recorded', { weight: hideBalances ? t('hidden') : displayAmount(outcome.weight) })}</p>}
      {outcome && !outcome.ok && (
        <p role="alert">
          {'wallet' in outcome
            ? t(outcome.wallet === 'none' ? 'walletNone' : outcome.wallet === 'rejected' ? 'walletRejected' : 'walletFailed')
            : refusalWords(outcome.failure, t)}
        </p>
      )}
    </form>
  );
}

/** Totals per choice, best first by the service's ranking. Quadratic totals are square roots of whole tokens. */
export function ChoiceTallyView({
  choices,
  tally,
  closedRanked,
}: {
  choices: readonly string[];
  tally: ChoiceTally;
  closedRanked: boolean;
}) {
  const t = useWords(),
    { hideBalances } = usePreferences();
  const amount = (value: string) => (hideBalances ? t('hidden') : displayAmount(value));
  const rankOf = new Map(tally.ranking.map((choice, position) => [choice, position + 1]));
  return (
    <section className="lt-stack" aria-label={t('choiceTally')}>
      <Text as="h3" variant="label">
        {t('choiceTally')}
      </Text>
      <ScrollTable label={t('choiceTally')} headers={[t('hChoice'), t('hTotal'), t('hRank')]}>
        {choices.map((choice, index) => (
          <tr key={index}>
            <td lang="und">{choice}</td>
            <td>{amount(tally.totals[index] ?? '0')}</td>
            <td>{rankOf.get(index) ?? '–'}</td>
          </tr>
        ))}
      </ScrollTable>
      <Details
        items={[
          [t('abstainWeight'), amount(tally.abstainWeight)],
          [t('voters'), String(tally.voterCount)],
        ]}
      />
      {tally.rounds && <p className="lt-muted">{t('rounds', { count: String(tally.rounds.length) })}</p>}
      {closedRanked && <p role="status">{t('closedRanked')}</p>}
    </section>
  );
}
