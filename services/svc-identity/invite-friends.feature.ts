export default {
  name: 'Bring a friend',
  called: ['referral', 'referral link', 'affiliate programme', 'invite a friend', 'rank', 'perks', 'levels', 'commission'],
  for: 'Books who brought whom, and what a rank or a brought trader earns.',
  never: ['Nobody brings themself, and each step earns once.', 'A frozen account earns nothing.'],
  note: 'Nobody can reach it: no screen makes an invitation link, and nothing promises one. The Partner desk pays a group’s leader at the exchange and is another thing.',
  reads: ['account', 'result'],
  changes: ['account'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: ['services/svc-identity/src/affiliates', 'services/svc-identity/src/rank'],
  marks: ['IDENTITY_AFFILIATES_SHARE_TAG_HIT', 'IDENTITY_RANK_GET'],
  proof: [
    'services/svc-identity/src/affiliates/referral-attach.test.ts',
    'services/svc-identity/src/affiliates/accrual-store-one-per-hop.test.ts',
  ],
};
