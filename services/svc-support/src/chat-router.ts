import { z } from 'zod';
import { requireScope, type Principal } from '@intafaced/auth';
import {
  supportChatAcceptInputSchema,
  supportChatDeskPollInputSchema,
  supportChatDeskPollSchema,
  supportChatDeskSessionSchema,
  supportChatEnquiriesInputSchema,
  supportChatEnquirySchema,
  supportChatIdentityTokenSchema,
  supportChatInboxInputSchema,
  supportChatMessageSchema,
  supportChatReplyInputSchema,
  supportRequestSourceInputSchema,
  supportRequestSourceSchema,
} from '@intafaced/contracts/support-chat';
import { scopedProcedure } from '@intafaced/contracts/trpc';
import type { SupportChat } from './chat.js';
import { requireSupportOps, SupportError } from './support-service.js';
import { SUPPORT_CHAT_AVAILABILITY } from '@intafaced/contracts/support-chat-availability-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { supportRefusal } from './record-refusal.js';
import { SUPPORT_CHAT_OPEN } from '@intafaced/contracts/support-chat-open-procedures';
import { SUPPORT_CHAT_SEND } from '@intafaced/contracts/support-chat-send-procedures';
import { SUPPORT_CHAT_POLL } from '@intafaced/contracts/support-chat-poll-procedures';
import { SUPPORT_CHAT_CLOSE } from '@intafaced/contracts/support-chat-close-procedures';
import { SUPPORT_CHAT_CONTINUE_BY_EMAIL } from '@intafaced/contracts/support-chat-continue-by-email-procedures';

export function chatProcedures(chat: SupportChat | undefined, mapError: (err: unknown) => never) {
  const run = async <T>(call: (chat: SupportChat) => Promise<T>): Promise<T> => {
    try {
      if (!chat) throw new SupportError('chat is not wired in this process', 'support.chat_unwired');
      return await call(chat);
    } catch (err) {
      mapError(err);
    }
  };
  const accountOf = (principal: Principal | null | undefined): string | null => {
    if (!principal) return null;
    requireScope(principal, 'support:write');
    return principal.userId;
  };
  return {
    chatAvailability: mountRecord(SUPPORT_CHAT_AVAILABILITY, () => run((c) => c.availability()), supportRefusal),

    chatIdentityToken: scopedProcedure('support:write')
      .output(supportChatIdentityTokenSchema)
      .mutation(({ ctx }) => run(async (c) => c.identityToken(ctx.principal!.userId))),

    chatOpen: mountRecord(SUPPORT_CHAT_OPEN, ({ ctx, input }) => run((c) => c.open(accountOf(ctx.principal), input)), supportRefusal),

    chatSend: mountRecord(
      SUPPORT_CHAT_SEND,
      ({ ctx, input }) => run((c) => c.send({ userId: accountOf(ctx.principal), accessToken: input.accessToken }, input)),
      supportRefusal,
    ),

    chatPoll: mountRecord(
      SUPPORT_CHAT_POLL,
      ({ ctx, input }) => run((c) => c.poll({ userId: accountOf(ctx.principal), accessToken: input.accessToken }, input)),
      supportRefusal,
    ),

    chatClose: mountRecord(
      SUPPORT_CHAT_CLOSE,
      ({ ctx, input }) => run((c) => c.close({ userId: accountOf(ctx.principal), accessToken: input.accessToken }, input.sessionId)),
      supportRefusal,
    ),

    chatContinueByEmail: mountRecord(
      SUPPORT_CHAT_CONTINUE_BY_EMAIL,
      ({ ctx, input }) =>
        run((c) => c.continueByEmail({ userId: accountOf(ctx.principal), accessToken: input.accessToken }, input.sessionId)),
      supportRefusal,
    ),

    chatInbox: scopedProcedure('support:ops')
      .input(supportChatInboxInputSchema)
      .output(z.array(supportChatDeskSessionSchema))
      .query(({ ctx, input }) =>
        run(async (c) => {
          requireSupportOps(ctx.principal!);
          return c.inbox(input.limit);
        }),
      ),

    chatAccept: scopedProcedure('support:ops')
      .input(supportChatAcceptInputSchema)
      .output(supportChatDeskSessionSchema)
      .mutation(({ ctx, input }) =>
        run(async (c) => {
          requireSupportOps(ctx.principal!);
          return c.accept(ctx.principal!.userId, input.sessionId);
        }),
      ),

    chatReply: scopedProcedure('support:ops')
      .input(supportChatReplyInputSchema)
      .output(supportChatMessageSchema)
      .mutation(({ ctx, input }) =>
        run(async (c) => {
          requireSupportOps(ctx.principal!);
          return c.reply(ctx.principal!.userId, input);
        }),
      ),

    chatDeskPoll: scopedProcedure('support:ops')
      .input(supportChatDeskPollInputSchema)
      .output(supportChatDeskPollSchema)
      .query(({ ctx, input }) =>
        run(async (c) => {
          requireSupportOps(ctx.principal!);
          return c.deskPoll(input);
        }),
      ),

    chatDeskClose: scopedProcedure('support:ops')
      .input(supportChatAcceptInputSchema)
      .output(supportChatDeskSessionSchema)
      .mutation(({ ctx, input }) =>
        run(async (c) => {
          requireSupportOps(ctx.principal!);
          return c.deskClose(ctx.principal!.userId, input.sessionId);
        }),
      ),

    chatEnquiries: scopedProcedure('support:ops')
      .input(supportChatEnquiriesInputSchema)
      .output(z.array(supportChatEnquirySchema))
      .query(({ ctx, input }) =>
        run(async (c) => {
          requireSupportOps(ctx.principal!);
          return c.enquiries(input.sessionId, input.limit);
        }),
      ),

    requestSource: scopedProcedure('support:ops')
      .input(supportRequestSourceInputSchema)
      .output(supportRequestSourceSchema.nullable())
      .query(({ ctx, input }) =>
        run(async (c) => {
          const operator = ctx.principal!;
          requireSupportOps(operator);
          return c.requestSource(operator.userId, input.ticketId);
        }),
      ),
  };
}
