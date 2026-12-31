export default {
  name: 'The door to our services',
  called: ['gateway', 'edge', 'api gateway', 'rate limit', 'principal'],
  for: 'Lets a call through to a service only with a proven person and an open switch.',
  never: [
    'An unlisted path is refused, never passed on.',
    'What a caller claims about themself is thrown away.',
    'A test door doesn’t exist outside a test network.',
  ],
  note: 'svc-ws, the live prices, stands beside it and holds no secret.',
  reads: ['account', 'permission'],
  on: { desktop: 'not on the desktop', phone: 'not on the phone' },
  code: ['services/svc-edge/src/routes.ts#UPSTREAMS', 'services/svc-edge/src/principal-exchange.ts', 'services/svc-ws/src'],
  marks: ['UPSTREAMS'],
  proof: [
    'services/svc-edge/src/routes.test.ts',
    'services/svc-edge/src/principal-exchange.test.ts',
    'services/svc-ws/src/private/hub.test.ts',
  ],
};
