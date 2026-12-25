/**
 * The name somebody chose for themselves. Null: they chose none, and carry the one that sign-up made (`services/svc-identity/src/auth/sign-up.ts`),
 * which reads like a machine's. Your account shows that one in full, because others see it.
 */
export const chosenName = (name: string | null | undefined): string | null => (name && !/^trader_[0-9a-f]{12}$/.test(name) ? name : null);
