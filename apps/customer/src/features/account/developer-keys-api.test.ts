import { describe, expect, it } from 'vitest';
import { environmentFile } from './developer-keys-api';

const variables = (file: string) =>
  Object.fromEntries(file.split('\n').flatMap((line) => (/^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line) ? [line.split('=')] : [])));

describe('downloaded API key environment file', () => {
  // Catches: the downloaded key file naming the signing secret differently from the order samples on the developers page (curl, Python, JavaScript read INTAFACED_SIGNING_SECRET), so a fresh key's sample crashed at createHmac before any order was sent; both are plain strings, so types pass it.
  it('defines the key and signing secret under the names the order samples read', () => {
    expect(variables(environmentFile('TEST_key', 'TEST_signing_secret'))).toEqual({
      INTAFACED_API_KEY: 'TEST_key',
      INTAFACED_SIGNING_SECRET: 'TEST_signing_secret',
    });
  });
});
