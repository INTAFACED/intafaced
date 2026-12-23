export const keyScopes = ['pay:read', 'pay:write', 'pay:refund'] as const;
export const isPayKey = (scopes: readonly string[]) => scopes.some((scope) => scope.startsWith('pay:'));
