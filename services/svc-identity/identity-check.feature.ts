export default {
  name: 'Identity check',
  called: ['kyc', 'verify identity', 'verification', 'proof of address', 'selfie', 'sanctions'],
  for: 'Checks who somebody is, and which parts of the product that opens.',
  never: ['Documents are kept encrypted, and only who must decide sees them.', 'A blank sanctions list refuses.'],
  reads: ['account'],
  changes: ['permission'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: ['services/svc-identity/src/kyc', 'packages/contracts/src/identity-kyc-procedures.ts'],
  marks: ['IDENTITY_KYC_SUBMIT'],
  proof: ['services/svc-identity/src/kyc/cases.pg.test.ts', 'services/svc-identity/src/kyc/pii-isolation.gate.test.ts'],
};
