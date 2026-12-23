import { z } from 'zod';
import { sessionSchema, type Session } from '../session/plain';

export const signInAnswerSchema = sessionSchema.extend({ recoveryCodesLeft: z.number().int().min(0).optional() });
export type SignInAnswer = z.infer<typeof signInAnswerSchema>;

export function validAuthSession(value: Session): boolean {
  if (!sessionSchema.safeParse(value).success) return false;
  const time = Date.parse(value.expiresAt);
  return Number.isFinite(time) && time > Date.now() && value.accessToken.trim().length > 0;
}
