import { createHash } from 'node:crypto';
import type {
  AccountState,
  SupportAccountGrounding,
  SupportCaseFile,
  SupportCitation,
  SupportCitationKind,
  SupportComment,
  SupportEscalationReason,
  SupportKbArticle,
} from '@intafaced/contracts';

export function digestOf(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function cite(kind: SupportCitationKind, ref: string, content: string, readAt: string): SupportCitation {
  return { kind, ref, digest: digestOf(content), readAt };
}

export function citeKbArticle(article: SupportKbArticle, readAt: string): SupportCitation {
  return cite('kb_article', article.id, `${article.titleKey}\0${article.bodyKey}`, readAt);
}

export function citeAccountState(state: AccountState, readAt: string): SupportCitation {
  return cite('account_state', state.userId, `${state.status}\0${state.kycTier}`, readAt);
}

export function citeComment(comment: SupportComment, readAt: string): SupportCitation {
  return cite('ticket_comment', comment.id, comment.body, readAt);
}

export type CaseFileRefuseReason = 'ungrounded' | 'empty_summary';

export type BuildCaseFileResult =
  { readonly status: 'ok'; readonly caseFile: SupportCaseFile } | { readonly status: 'refuse'; readonly reason: CaseFileRefuseReason };

export function buildCaseFile(input: {
  ticketId: string;
  escalatedBy: string;
  reason: SupportEscalationReason;
  summary: string;
  citations: readonly SupportCitation[];
  grounding: SupportAccountGrounding;
  now?: Date;
}): BuildCaseFileResult {
  const summary = input.summary.trim();
  if (summary.length === 0) return { status: 'refuse', reason: 'empty_summary' };
  if (input.citations.length === 0) return { status: 'refuse', reason: 'ungrounded' };

  return {
    status: 'ok',
    caseFile: {
      ticketId: input.ticketId,
      escalatedBy: input.escalatedBy,
      reason: input.reason,
      citations: [...input.citations],
      grounding: input.grounding,
      summary,
      createdAt: (input.now ?? new Date()).toISOString(),
    },
  };
}

export function groundingFor(state: AccountState | null, readAt: string): SupportAccountGrounding {
  return state === null ? { status: 'unread', reason: 'plane_dark' } : { status: 'read', state, readAt };
}
