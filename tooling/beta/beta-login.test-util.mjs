import { generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** An outer login of the tests' own, which really signs: the front believes nothing else. */
const ISSUER = 'https://test-team.cloudflareaccess.com';
const AUD = 'd'.repeat(64);
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-login-'));
process.once('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const tunnelFile = path.join(dir, 'tunnel.yml');
fs.writeFileSync(
  tunnelFile,
  `ingress:\n${['beta.intafaced.com', 'beta-mail.intafaced.com']
    .map(
      (host) =>
        `  - hostname: ${host}\n    originRequest:\n      access:\n        required: true\n        teamName: test-team\n        audTag:\n          - ${AUD}\n`,
    )
    .join('')}`,
);
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Hand these to `frontApp` or `frontMail`, so that they know this login. */
export const testLogin = Object.freeze({
  tunnelFile,
  certs: async () => [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256' }],
});
export function signedJwt(claims) {
  const text = `${part({ alg: 'RS256', kid: 'test' })}.${part({ iss: ISSUER, aud: [AUD], exp: Math.floor(Date.now() / 1000) + 3600, ...claims })}`;
  return `${text}.${sign('RSA-SHA256', Buffer.from(text), keys.privateKey).toString('base64url')}`;
}
/** The same words with nobody's signature. */
export const plantedJwt = (claims) =>
  `${part({ alg: 'RS256', kid: 'test' })}.${part({ iss: ISSUER, aud: [AUD], exp: 9_999_999_999, ...claims })}.c2ln`;
