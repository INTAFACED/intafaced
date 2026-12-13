import { turnkeyAdapter } from '../src/embedded-wallet/turnkey.js';
import { softwarePasskey } from '../src/embedded-wallet/software-passkey.js';

const OWNER_REF = 'TEST-live-check';

const passkey = softwarePasskey('localhost', 'http://localhost');
const maker = turnkeyAdapter({
  organizationId: process.env.TURNKEY_ORGANIZATION_ID,
  apiPublicKey: process.env.TURNKEY_API_PUBLIC_KEY,
  apiPrivateKey: process.env.TURNKEY_API_PRIVATE_KEY,
});
try {
  const wallet = await maker.createWallet({ ownerRef: OWNER_REF, passkey });
  console.log(`wallet provider: TEST wallet for ${wallet.ownerRef}, address ${wallet.address}, no seed phrase`);
} catch (err) {
  console.error(`wallet provider: ${err instanceof Error ? `${err.name}: ${err.message}` : 'failed'}`);
  process.exit(1);
}
