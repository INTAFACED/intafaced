import { z } from 'zod';
import type { StepUpBegin } from './security-step-up';

const signinMethods = z.object({
  password: z.boolean(),
  emailCode: z.object({ on: z.boolean(), address: z.string().nullable(), proved: z.boolean() }),
  passkeys: z.number().int().min(0),
  wallets: z.array(z.object({ address: z.string().regex(/^0x[0-9a-f]{40}$/), linkedAt: z.string() })),
  providers: z.array(z.string()),
  phone: z.string().nullable(),
});
export type SigninMethods = z.infer<typeof signinMethods>;

export type MethodName = 'password' | 'email_code' | 'sms_code' | `wallet_siwe:${string}` | `social:${string}`;
export const walletMethod = (address: string): MethodName => `wallet_siwe:${address.toLowerCase()}`;

export function waysIn(methods: SigninMethods): number {
  const emailCode = methods.emailCode.on && methods.emailCode.proved;
  return (methods.password ? 1 : 0) + (emailCode ? 1 : 0) + methods.passkeys + methods.wallets.length + methods.providers.length;
}

export function methodStepUp(change: 'link' | 'unlink', method: MethodName, clientRequestId: string): StepUpBegin {
  return {
    scope: change === 'link' ? 'identity.step_up.link_method' : 'identity.step_up.unlink_method',
    purpose: change === 'link' ? 'account.signinMethod.link' : 'account.signinMethod.unlink',
    target: method,
    fields: { method, clientRequestId },
  };
}

export function cleanPhone(raw: string): string | null {
  const phone = raw.replace(/[\s().-]/g, '');
  return /^\+[1-9][0-9]{6,14}$/.test(phone) ? phone : null;
}
