import { z } from 'zod';
import { rooms, isSignInDestination } from '../../app/navigation';

export const authKinds = ['register', 'password', 'options', 'passkey', 'secondStep', 'wallet'] as const;
const roomPatterns = new Set(rooms.filter(isSignInDestination).map((room) => room.path));
export const recordSchema = z
  .object({
    localRef: z.string().guid(),
    kind: z.enum(authKinds),
    createdAt: z
      .string()
      .datetime()
      .refine((value) => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value),
    target: z.string().refine((value) => value === 'invite' || roomPatterns.has(value)),
  })
  .strict();
