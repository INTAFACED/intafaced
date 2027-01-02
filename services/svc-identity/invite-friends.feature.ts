export default {
  name: 'Bring a friend',
  called: ['referral', 'referral link', 'affiliate programme', 'invite a friend', 'rank', 'perks', 'levels', 'commission'],
  for: 'Gives somebody one link for their friends and says how many joined with it. Behind it, books who brought whom and what that would earn.',
  never: [
    'Nobody brings themself, and each step earns once.',
    'A frozen account earns nothing.',
    'Who joined is never said, only how many.',
    'No reward is promised while the owner has set none.',
  ],
  note: 'The Partner desk pays a group’s leader at the exchange and is another thing.',
  reads: ['account', 'result'],
  changes: ['account'],
  does: ['person:make my link'],
  on: { desktop: 'apps/customer/src/next/ui/you/invite.tsx', phone: 'apps/customer/src/next/ui/you/invite.tsx' },
  code: ['services/svc-identity/src/affiliates', 'services/svc-identity/src/rank'],
  marks: ['IDENTITY_AFFILIATES_SHARE_TAG_HIT', 'IDENTITY_RANK_GET'],
  proof: [
    'services/svc-identity/src/affiliates/referral-attach.test.ts',
    'services/svc-identity/src/affiliates/accrual-store-one-per-hop.test.ts',
  ],
};
