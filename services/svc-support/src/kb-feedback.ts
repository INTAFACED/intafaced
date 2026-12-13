export const SUPPORT_FEEDBACK_RATE_LIMIT_UNSET = 'support.feedback_rate_limit_unset' as const;
export const SUPPORT_FEEDBACK_RATE_EXCEEDED = 'support.feedback_rate_exceeded' as const;
export const SUPPORT_FEEDBACK_REQUEST_INVALID = 'support.feedback_request_invalid' as const;
export const SUPPORT_SEARCH_QUERY_TOO_LONG = 'support.search_query_too_long' as const;
export const SUPPORT_ASSISTANT_MODEL_UNSET = 'support.assistant_model_unset' as const;
export const FEEDBACK_COMMENT_MAX = 2_000;
export const SEARCH_QUERY_CONTRACT_MAX = 200;

export const READER_ACTOR_PREFIX = 'reader:';

export function readerActorId(token: string): string {
  return `${READER_ACTOR_PREFIX}${token}`;
}

export function feedbackRequestCopy(articleId: string, version: number, comment: string): { subject: string; body: string } {
  return {
    subject: `Article ${articleId}`.slice(0, 200),
    body: `This request is about help article ${articleId} (version ${version}).\n${comment.trim()}`,
  };
}

export function feedbackRateCutoff(nowIso: string, windowSeconds: number): string {
  return new Date(Date.parse(nowIso) - windowSeconds * 1000).toISOString();
}
