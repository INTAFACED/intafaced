export const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
export const USER_ID = '22222222-2222-4222-8222-222222222222';
export const DAY = 86_400_000;
export const iso = (ms) => new Date(ms).toISOString();
export const hex = (prefix, n) => {
  const id = `${prefix}${String(n).padStart(6, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))
    throw new Error(`stand-in minted an invalid uuid: ${id}`);
  return id;
};
export const TEAM = {
  finance: { userId: 'b1111111-1111-4111-8111-111111111111', memberId: 'a1111111-1111-4111-8111-111111111111', label: 'TEST Accounts' },
  developer: { userId: 'b2222222-2222-4222-8222-222222222222', memberId: 'a2222222-2222-4222-8222-222222222222', label: 'TEST Dev' },
  invited: {
    userId: 'b3333333-3333-4333-8333-333333333333',
    memberId: 'a3333333-3333-4333-8333-333333333333',
    label: 'TEST Viewer invite',
  },
};
export const startOfDay = (ms) => Math.floor(ms / DAY) * DAY;
