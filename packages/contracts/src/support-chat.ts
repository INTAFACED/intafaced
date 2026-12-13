import { z } from 'zod';

export const SUPPORT_CHAT_POLL_MS = 2_000;
export const SUPPORT_CHAT_MESSAGE_MAX = 2_000;
export const SUPPORT_CHAT_NAME_MAX = 120;
export const SUPPORT_CHAT_EMAIL_MAX = 254;
export const SUPPORT_CHAT_PAGE_MAX = 200;

export const SUPPORT_CHAT_CLOSED = 'support.chat_closed';
export const SUPPORT_CHAT_NOT_FOUND = 'support.chat_not_found';
export const SUPPORT_CHAT_IDENTITY_INVALID = 'support.chat_identity_invalid';
export const SUPPORT_CHAT_IDENTITY_TTL_UNSET = 'support.chat_identity_ttl_unset';
export const SUPPORT_CHAT_RATE_LIMIT_UNSET = 'support.chat_rate_limit_unset';
export const SUPPORT_CHAT_RATE_LIMITED = 'support.chat_rate_limited';
export const SUPPORT_CHAT_AGENT_UNAVAILABLE = 'support.chat_agent_unavailable';
export const SUPPORT_CHAT_AGENT_NOT_ONLINE = 'support.chat_agent_not_online';
export const SUPPORT_CHAT_ALREADY_ACCEPTED = 'support.chat_already_accepted';
export const SUPPORT_CHAT_NOT_ACCEPTED = 'support.chat_not_accepted';
export const SUPPORT_CHAT_PRECHAT_INVALID = 'support.chat_prechat_invalid';
export const SUPPORT_CHAT_MESSAGE_CONFLICT = 'support.chat_message_conflict';

export const SUPPORT_CHAT_ERROR_CODES = [
  SUPPORT_CHAT_CLOSED,
  SUPPORT_CHAT_NOT_FOUND,
  SUPPORT_CHAT_IDENTITY_INVALID,
  SUPPORT_CHAT_IDENTITY_TTL_UNSET,
  SUPPORT_CHAT_RATE_LIMIT_UNSET,
  SUPPORT_CHAT_RATE_LIMITED,
  SUPPORT_CHAT_AGENT_UNAVAILABLE,
  SUPPORT_CHAT_AGENT_NOT_ONLINE,
  SUPPORT_CHAT_ALREADY_ACCEPTED,
  SUPPORT_CHAT_NOT_ACCEPTED,
  SUPPORT_CHAT_PRECHAT_INVALID,
  SUPPORT_CHAT_MESSAGE_CONFLICT,
] as const;
export type SupportChatErrorCode = (typeof SUPPORT_CHAT_ERROR_CODES)[number];

export const SUPPORT_CHAT_PRECHAT_FIELDS = ['name', 'email'] as const;
export const supportChatPrechatFieldSchema = z.enum(SUPPORT_CHAT_PRECHAT_FIELDS);
export type SupportChatPrechatField = z.infer<typeof supportChatPrechatFieldSchema>;

export const supportChatAgentsSchema = z.enum(['online', 'busy', 'offline']);
export type SupportChatAgents = z.infer<typeof supportChatAgentsSchema>;

export const supportChatAvailabilitySchema = z
  .object({
    agents: supportChatAgentsSchema,
    hours: z.string().nullable(),
    prechatFields: z.array(supportChatPrechatFieldSchema),
    pollMs: z.number().int().positive(),
  })
  .strict();
export type SupportChatAvailability = z.infer<typeof supportChatAvailabilitySchema>;

const clientKey = z.string().trim().min(8).max(200);
const accessToken = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/, 'Expected a chat access token');
const sessionId = z.string().guid();

export const supportChatIdentityTokenSchema = z.object({ token: z.string().min(16).max(600), expiresAt: z.string() }).strict();
export type SupportChatIdentityToken = z.infer<typeof supportChatIdentityTokenSchema>;

export const supportChatOpenKeySchema = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/, 'Expected a 256-bit chat key');

export const supportChatOpenInputSchema = z
  .object({
    clientKey: supportChatOpenKeySchema,
    identity: z.string().max(600).optional(),
    prechat: z
      .object({
        name: z.string().trim().min(1).max(SUPPORT_CHAT_NAME_MAX).optional(),
        email: z.string().trim().toLowerCase().max(SUPPORT_CHAT_EMAIL_MAX).email().optional(),
      })
      .strict()
      .optional(),
    message: z.string().trim().min(1).max(SUPPORT_CHAT_MESSAGE_MAX),
  })
  .strict();
export type SupportChatOpenInput = z.infer<typeof supportChatOpenInputSchema>;

export const supportChatClaimSchema = z.enum(['none', 'verified', 'refused']);
export const supportChatStatusSchema = z.enum(['waiting', 'active', 'closed']);
export type SupportChatStatus = z.infer<typeof supportChatStatusSchema>;
export const supportChatProfileTypeSchema = z.enum(['individual', 'business']);
export type SupportChatProfileType = z.infer<typeof supportChatProfileTypeSchema>;

export const supportChatMessageSchema = z
  .object({
    id: z.string().guid(),
    sessionId,
    seq: z.number().int().positive(),
    author: z.enum(['customer', 'agent']),
    clientMessageId: z.string(),
    body: z.string(),
    createdAt: z.string(),
  })
  .strict();
export type SupportChatMessage = z.infer<typeof supportChatMessageSchema>;

export const supportChatSessionSchema = z
  .object({
    id: sessionId,
    status: supportChatStatusSchema,
    identity: z.enum(['account', 'guest']),
    claim: supportChatClaimSchema,
    claimRefusal: z.string().nullable(),
    waitingForAgent: z.boolean(),
    ticketId: z.string().guid().nullable(),
    createdAt: z.string(),
    closedAt: z.string().nullable(),
  })
  .strict();
export type SupportChatSession = z.infer<typeof supportChatSessionSchema>;

export const supportChatOpenResultSchema = z
  .object({
    session: supportChatSessionSchema,
    accessToken,
    first: supportChatMessageSchema,
  })
  .strict();
export type SupportChatOpenResult = z.infer<typeof supportChatOpenResultSchema>;

const sessionRef = { sessionId, accessToken: accessToken.optional() };

export const supportChatSendInputSchema = z
  .object({ ...sessionRef, clientMessageId: clientKey, body: z.string().trim().min(1).max(SUPPORT_CHAT_MESSAGE_MAX) })
  .strict();
export type SupportChatSendInput = z.infer<typeof supportChatSendInputSchema>;

export const supportChatPollInputSchema = z.object({ ...sessionRef, after: z.number().int().min(0) }).strict();
export type SupportChatPollInput = z.infer<typeof supportChatPollInputSchema>;

export const supportChatPollSchema = z
  .object({ session: supportChatSessionSchema, messages: z.array(supportChatMessageSchema), pollMs: z.number().int().positive() })
  .strict();
export type SupportChatPoll = z.infer<typeof supportChatPollSchema>;

export const supportChatSessionInputSchema = z.object(sessionRef).strict();
export type SupportChatSessionInput = z.infer<typeof supportChatSessionInputSchema>;

export const supportChatEmailResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('emailed'), session: supportChatSessionSchema }).strict(),
  z.object({ status: z.literal('not_connected'), code: z.literal('vendor.email'), session: supportChatSessionSchema }).strict(),
]);
export type SupportChatEmailResult = z.infer<typeof supportChatEmailResultSchema>;

export const supportChatDeskSessionSchema = supportChatSessionSchema
  .extend({
    userId: z.string().nullable(),
    agentId: z.string().nullable(),
    acceptedAt: z.string().nullable(),
    profileType: supportChatProfileTypeSchema.nullable(),
    profileRead: z.enum(['read', 'unread', 'guest']),
    lastSeq: z.number().int().min(0),
  })
  .strict();
export type SupportChatDeskSession = z.infer<typeof supportChatDeskSessionSchema>;

export const supportChatInboxInputSchema = z.object({ limit: z.number().int().min(1).max(SUPPORT_CHAT_PAGE_MAX) }).strict();
export const supportChatAcceptInputSchema = z.object({ sessionId }).strict();
export const supportChatReplyInputSchema = z
  .object({ sessionId, clientMessageId: clientKey, body: z.string().trim().min(1).max(SUPPORT_CHAT_MESSAGE_MAX) })
  .strict();
export const supportChatDeskPollInputSchema = z.object({ sessionId, after: z.number().int().min(0) }).strict();
export const supportChatDeskPollSchema = z
  .object({ session: supportChatDeskSessionSchema, messages: z.array(supportChatMessageSchema), pollMs: z.number().int().positive() })
  .strict();

export const supportChatEnquirySchema = z
  .object({
    id: z.string().guid(),
    source: z.literal('chat'),
    sessionId,
    name: z.string().nullable(),
    hasEmail: z.boolean(),
    createdAt: z.string(),
  })
  .strict();
export type SupportChatEnquiry = z.infer<typeof supportChatEnquirySchema>;
export const supportChatEnquiriesInputSchema = z
  .object({ sessionId: sessionId.optional(), limit: z.number().int().min(1).max(SUPPORT_CHAT_PAGE_MAX) })
  .strict();

export const supportRequestSourceSchema = z
  .object({
    ticketId: z.string().guid(),
    source: z.literal('chat'),
    sessionId,
    profileType: supportChatProfileTypeSchema.nullable(),
    profileRead: z.enum(['read', 'unread', 'guest']),
    transcript: z.array(supportChatMessageSchema),
  })
  .strict();
export type SupportRequestSource = z.infer<typeof supportRequestSourceSchema>;
export const supportRequestSourceInputSchema = z.object({ ticketId: z.string().guid() }).strict();
