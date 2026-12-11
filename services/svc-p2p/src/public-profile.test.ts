import { createIdentityPublicProfile } from './public-profile.js';
import { SECRET, keyCases } from './s2s-keys-fixture.js';

const USER = '22222222-2222-4222-8222-222222222222';


keyCases('svc-p2p -> svc-identity public handle', 'svc-identity', async (fetchImpl, s2s) => {
  await createIdentityPublicProfile('http://identity', SECRET, s2s, fetchImpl)
    .lookup(USER)
    .catch(() => undefined);
});
