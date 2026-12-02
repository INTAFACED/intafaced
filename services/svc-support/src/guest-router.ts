import type { GuestRequests } from './guest-requests.js';
import { SupportError } from './support-service.js';
import { SUPPORT_GUEST_CREATE } from '@intafaced/contracts/support-guest-create-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { supportRefusal } from './record-refusal.js';
import { SUPPORT_GUEST_THREAD } from '@intafaced/contracts/support-guest-thread-procedures';
import { SUPPORT_GUEST_REPLY } from '@intafaced/contracts/support-guest-reply-procedures';
import { SUPPORT_GUEST_VERIFY } from '@intafaced/contracts/support-guest-verify-procedures';

/**
 * The guest path (SP-tickets-01): public calls, no session. `GuestRequests` checks the tokens. The tokens travel in the body of a POST, never in an address. With no guest path wired, every call refuses
 * `vendor.email`.
 */
export function guestProcedures(guests: GuestRequests | undefined, mapError: (err: unknown) => never) {
  const run = async <T>(call: (guests: GuestRequests) => Promise<T>): Promise<T> => {
    try {
      if (!guests) throw new SupportError('a verification email needs an email sender', 'vendor.email');
      return await call(guests);
    } catch (err) {
      mapError(err);
    }
  };
  return {
    guestCreate: mountRecord(SUPPORT_GUEST_CREATE, ({ input }) => run((g) => g.create(input)), supportRefusal),
    guestVerify: mountRecord(SUPPORT_GUEST_VERIFY, ({ input }) => run((g) => g.verify(input)), supportRefusal),
    guestThread: mountRecord(SUPPORT_GUEST_THREAD, ({ input }) => run((g) => g.thread(input)), supportRefusal),
    guestReply: mountRecord(SUPPORT_GUEST_REPLY, ({ input }) => run((g) => g.reply(input)), supportRefusal),
  };
}
