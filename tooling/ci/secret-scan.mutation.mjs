#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCAN = resolve(dirname(fileURLToPath(import.meta.url)), 'secret-scan.mjs');

const V = 'MUTANT-not-a-real-credential-0000';

const DIGIT_BEARING_UPPER_SNAKE = 'PROD_ADMIN_PW_2026_XK9Q';
const TELEGRAM_BOT_SHAPED_PATH = `/bot123456789:AAH${V}/sendMessage`;
const SLACK_WEBHOOK_SHAPED_PATH = `/services/T0AAAA/B0BBBB/${V}`;
const HOOK_ROUTE = '/hooks/qwhzkxpmvbtnrlsd';
const declaration = (left, value) => `${left} = ${JSON.stringify(value)};\n`;

/**
 * @typedef {object} Mutant
 * @property {string} id
 * @property {string} file
 * @property {string} content
 * @property {boolean} catch
 * @property {string} why
 */

/** @type {Mutant[]} */
const MUTANTS = [
  {
    id: 'recorded-answer-token-field-holding-a-coin',
    file: 'packages/pretend-venue/test/real/userNonFundingLedgerUpdates.json',
    content: '{\n  "token": "USDC",\n  "amount": "1.0"\n}\n',
    catch: false,
    why: "the exchange calls a coin `token`: in this one recorded answer a coin's short name is public",
  },
  {
    id: 'recorded-answer-token-field-holding-a-token',
    file: 'packages/pretend-venue/test/real/userNonFundingLedgerUpdates.json',
    content: `{\n  "token": "${V}"\n}\n`,
    catch: true,
    why: 'only the two coin names are let through there: anything else under `token` is still a finding',
  },
  {
    id: 'recorded-answer-secret-beside-a-coin',
    file: 'packages/pretend-venue/test/real/userNonFundingLedgerUpdates.json',
    content: `{\n  "token": "HYPE",\n  "secret": "${V}"\n}\n`,
    catch: true,
    why: 'a coin on one line lets nothing through on the next one',
  },
  {
    id: 'recorded-answer-password-holding-a-coin',
    file: 'packages/pretend-venue/test/real/userNonFundingLedgerUpdates.json',
    content: '{\n  "password": "USDC"\n}\n',
    catch: true,
    why: 'only the key `token` is a coin: a password with the same word is still a finding',
  },
  {
    id: 'other-json-token-field-holding-a-coin',
    file: 'services/svc-trader-record/settings.json',
    content: '{\n  "token": "HYPE"\n}\n',
    catch: true,
    why: 'and only in that one recorded answer',
  },
  {
    id: 'neighbouring-recorded-answer-holding-a-coin',
    file: 'packages/pretend-venue/test/real/userFills.json',
    content: '{\n  "token": "USDC"\n}\n',
    catch: true,
    why: 'a file beside it, or a later one, shows its own false alarm first',
  },
  {
    id: 'properties-literal',
    file: 'svc/application.properties',
    content: `server.port=8080\nspring.redis.password=${V}\n`,
    catch: true,
    why: 'credential-shaped key assigned a literal — the original rule',
  },
  {
    id: 'properties-env-placeholder',
    file: 'svc/application.properties',
    content: 'spring.redis.password=${COINEX_REDIS_PASSWORD}\n',
    catch: false,
    why: '${VAR} with no default is the outcome the gate wants',
  },
  {
    id: 'json-token-field-holding-an-evm-address',
    file: 'packages/contracts/procedures/svc-protocol.schema.json',
    content:
      '{\n  "input": {\n    "owner": "0x1111111111111111111111111111111111111111",\n    "token": "0x2222222222222222222222222222222222222222",\n    "spender": "0x3333333333333333333333333333333333333333"\n  }\n}\n',
    catch: false,
    why: 'in the generated record schema, a sample input whose `token` is a contract address: 20 bytes of hex is an address, never key material',
  },
  {
    id: 'record-schema-key-field-holding-a-setting-name',
    file: 'packages/contracts/procedures/svc-bank.schema.json',
    content: '{\n  "input": {\n    "key": "fees",\n    "value": {}\n  }\n}\n{\n  "key": "jurisdiction_rules"\n}\n',
    catch: false,
    why: 'in the generated record schema, a sample input whose `key` names a setting: lowercase words are a name, never key material',
  },
  {
    id: 'record-schema-key-field-holding-a-token',
    file: 'packages/contracts/procedures/svc-bank.schema.json',
    content: `{\n  "key": "${V}"\n}\n`,
    catch: true,
    why: 'the setting-name exemption takes lowercase words only: a token under `key` is still a finding',
  },
  {
    id: 'record-schema-key-field-holding-a-long-lowercase-run',
    file: 'packages/contracts/procedures/svc-bank.schema.json',
    content: '{\n  "key": "mutantnotarealcredentialbutlongenough"\n}\n',
    catch: true,
    why: 'a setting name is at most 24 characters: a longer run of letters may be a passphrase and is still a finding',
  },
  {
    id: 'record-schema-key-field-holding-an-empty-business-key',
    file: 'packages/contracts/procedures/svc-ops.schema.json',
    content: '{\n  "input": {\n    "key": "announcement:0000000000000000",\n    "publish": true\n  }\n}\n',
    catch: false,
    why: 'in the generated record schema, a sample business key whose hex is one digit repeated carries no information',
  },
  {
    id: 'record-schema-token-field-holding-the-nil-uuid',
    file: 'packages/contracts/procedures/svc-identity.schema.json',
    content: '{\n  "input": {\n    "token": "00000000-0000-0000-0000-000000000000"\n  }\n}\n',
    catch: false,
    why: 'in the generated record schema, a capability token sampled as the nil uuid carries no information',
  },
  {
    id: 'record-schema-token-field-holding-a-real-uuid',
    file: 'packages/contracts/procedures/svc-identity.schema.json',
    content: '{\n  "token": "4d555441-4e54-4e6f-8e61-7265616c2d30"\n}\n',
    catch: true,
    why: 'the nil-uuid exemption takes all zeros only: any other uuid under `token` may be a live capability and is still a finding',
  },
  {
    id: 'record-schema-secret-field-holding-the-nil-uuid',
    file: 'packages/contracts/procedures/svc-identity.schema.json',
    content: '{\n  "secret": "00000000-0000-0000-0000-000000000000"\n}\n',
    catch: true,
    why: 'the nil-uuid exemption covers only `token`: the same value under `secret` is still a finding',
  },
  {
    id: 'other-json-token-field-holding-the-nil-uuid',
    file: 'packages/x/records.schema.json',
    content: '{\n  "token": "00000000-0000-0000-0000-000000000000"\n}\n',
    catch: true,
    why: 'the nil-uuid exemption is tied to the generated record files: elsewhere it is still a finding',
  },
  {
    id: 'record-schema-key-field-holding-a-business-key-with-real-hex',
    file: 'packages/contracts/procedures/svc-ops.schema.json',
    content: '{\n  "key": "announcement:4d5554414e542d6e6f742d612d7265616c2d63726564656e7469616c2d3030"\n}\n',
    catch: true,
    why: 'the empty-business-key exemption takes one repeated digit only: 32 bytes of real hex behind a prefix is still a finding',
  },
  {
    id: 'record-schema-key-field-holding-a-passphrase-before-an-empty-business-key',
    file: 'packages/contracts/procedures/svc-ops.schema.json',
    content: '{\n  "key": "correct-horse-battery-staple-more-words:00000000"\n}\n',
    catch: true,
    why: 'the empty-business-key prefix is at most 24 characters, as a setting name is: a longer run of words may be a passphrase and is still a finding',
  },
  {
    id: 'record-schema-secret-field-holding-an-empty-business-key',
    file: 'packages/contracts/procedures/svc-ops.schema.json',
    content: '{\n  "secret": "announcement:0000000000000000"\n}\n',
    catch: true,
    why: 'the empty-business-key exemption covers only `key`: the same value under `secret` is still a finding',
  },
  {
    id: 'other-json-key-field-holding-an-empty-business-key',
    file: 'packages/x/records.schema.json',
    content: '{\n  "key": "announcement:0000000000000000"\n}\n',
    catch: true,
    why: 'the empty-business-key exemption is tied to the generated record files: elsewhere it is still a finding',
  },
  {
    id: 'record-schema-secret-field-holding-a-setting-name',
    file: 'packages/contracts/procedures/svc-bank.schema.json',
    content: '{\n  "secret": "fees"\n}\n',
    catch: true,
    why: 'the setting-name exemption covers only `key`: a word under `secret` is still a finding',
  },
  {
    id: 'other-json-key-field-holding-a-setting-name',
    file: 'packages/x/records.schema.json',
    content: '{\n  "key": "fees"\n}\n',
    catch: true,
    why: 'the setting-name exemption is tied to the generated record files: the same word under `key` elsewhere is still a finding',
  },
  {
    id: 'json-refusal-code-mapped-to-trpc-status',
    file: 'packages/contracts/procedures/svc-protocol.schema.json',
    content: '{\n  "refusals": {\n    "amm.identical_tokens": "BAD_REQUEST",\n    "amm.seed_too_small": "BAD_REQUEST"\n  }\n}\n',
    catch: false,
    why: 'a refusal code named for tokens, mapped to the tRPC status it is sent with: a fixed status word is public',
  },
  {
    id: 'json-token-field-holding-32-bytes-of-hex',
    file: 'packages/contracts/procedures/svc-protocol.schema.json',
    content: '{\n  "token": "0x4d5554414e542d6e6f742d612d7265616c2d63726564656e7469616c2d3030"\n}\n',
    catch: true,
    why: '32 bytes of hex under a credential key is the shape of a private key; only exactly 20 bytes reads as an address',
  },
  {
    id: 'json-token-field-holding-a-status-word-with-more',
    file: 'packages/contracts/procedures/svc-protocol.schema.json',
    content: `{\n  "token": "BAD_REQUEST-${V}"\n}\n`,
    catch: true,
    why: 'a status word is exempt only whole: anything appended is a literal again',
  },
  {
    id: 'record-schema-secret-field-holding-20-bytes-of-hex',
    file: 'packages/contracts/procedures/svc-protocol.schema.json',
    content: '{\n  "secret": "0x4d5554414e542d6e6f742d612d7265616c2d3031"\n}\n',
    catch: true,
    why: 'the address exemption covers only `token` and `key`: 20 bytes of hex under `secret` (HMAC-SHA1-sized key material) is still a finding',
  },
  {
    id: 'env-api-key-holding-20-bytes-of-hex',
    file: 'services/svc-x/.env.example',
    content: 'API_KEY=0x4d5554414e542d6e6f742d612d7265616c2d3032\n',
    catch: true,
    why: 'outside the generated record schema no value is exempt by shape: a 20-byte hex api key in an env file is still a finding',
  },
  {
    id: 'other-json-token-field-holding-an-evm-address',
    file: 'packages/x/records.schema.json',
    content: '{\n  "token": "0x2222222222222222222222222222222222222222"\n}\n',
    catch: true,
    why: 'the exemption is tied to the generated record files: the same address under `token` in any other JSON file is still a finding',
  },
  {
    id: 'record-folder-other-json-token-field-holding-an-evm-address',
    file: 'packages/contracts/procedures/notes/svc-protocol.schema.json',
    content: '{\n  "token": "0x2222222222222222222222222222222222222222"\n}\n',
    catch: true,
    why: 'only a service file directly in packages/contracts/procedures/ is the generated record schema; a file in a folder below it is judged as before',
  },
  {
    id: 'record-schema-plain-key-holding-a-status-word',
    file: 'packages/contracts/procedures/svc-protocol.schema.json',
    content: '{\n  "password": "BAD_REQUEST"\n}\n',
    catch: true,
    why: 'a status word is exempt only as the value of a dotted refusal code, never under a plain credential key',
  },
  {
    id: 'compose-required-var',
    file: 'docker-compose.yml',
    content: 'services:\n  a:\n    environment:\n      JWT_ACCESS_SECRET: ${JWT_ACCESS_SECRET:?missing}\n',
    catch: false,
    why: '${VAR:?msg} is STRONGER than ${VAR} — compose refuses to start. Regressing this was one of the three bugs A1.4 found in its own first draft',
  },
  {
    id: 'compose-weak-default',
    file: 'docker-compose.yml',
    content: `services:\n  a:\n    environment:\n      REDIS_PASSWORD: \${REDIS_PASSWORD:-${V}}\n`,
    catch: true,
    why: 'a credential with a default boots insecurely instead of failing loudly — perimeter finding P3',
  },
  {
    id: 'yaml-inline-url-credential',
    file: 'conf/app.yml',
    content: `uri: mongodb://operator:${V}@10.0.0.5:27017/wallet\n`,
    catch: true,
    why: 'the MongoDB URI shape — a credential the key-name rule alone cannot see',
  },
  {
    id: 'matched-dev-pair-url',
    file: 'conf/app.yml',
    content: 'url: postgres://svc_trade:svc_trade@postgres:5432/intafaced\n',
    catch: false,
    why: 'password identical to username discloses nothing — the repo convention',
  },
  {
    id: 'test-database-url-token-key',
    file: '.env.example',
    content: 'TEST_DATABASE_URL_TOKEN=postgres://svc_token:svc_token@localhost:5433/intafaced_test\n',
    catch: false,
    why: 'a *_URL_TOKEN key is a URL, not a token — the NOT_ACTUALLY_SECRET carve-out',
  },
  {
    id: 'json-api-key-literal',
    file: 'conf/settings.json',
    content: `{\n  "apiKey": "${V}"\n}\n`,
    catch: true,
    why: 'JSON config is scanned like any other config file',
  },
  {
    id: 'i18n-bundle-prose',
    file: 'src/i18n/messages_zh_CN.properties',
    content: 'member.password.error=Password is incorrect\n',
    catch: false,
    why: 'i18n values are prose; scanning them is one false positive per string per language',
  },

  {
    id: 'json-tokens-file-path-list',
    file: 'apps/admin/.21st/design.json',
    content:
      '{\n  "sources": {\n    "tokens": ["src/app/globals.css", "../../packages/ui/src/tokens.css"],\n    "components": []\n  }\n}\n',
    catch: false,
    why: 'a `tokens` key listing design-token SOURCE FILES (the 21st design-context file) is a list of paths, not a credential',
  },
  {
    id: 'json-tokens-literal-list',
    file: 'conf/settings.json',
    content: `{\n  "tokens": ["${V}"]\n}\n`,
    catch: true,
    why: 'the file-path carve-out must not become a way to hide a credential in a list: no `/`, no extension, still a finding',
  },
  {
    id: 'json-tokens-path-list-with-secret',
    file: 'conf/settings.json',
    content: `{\n  "tokens": ["src/app/globals.css", "${V}"]\n}\n`,
    catch: true,
    why: 'ONE non-path element is enough to keep the whole list a finding',
  },
  {
    id: 'json-password-path-shaped-list',
    file: 'conf/settings.json',
    content: `{\n  "password": ["p@ss/${V}.k9"]\n}\n`,
    catch: true,
    why: 'the file-path carve-out is for the key `tokens` only: a path-shaped value under `password` is still a credential',
  },
  {
    id: 'yaml-api-key-path-shaped-list',
    file: 'conf/settings.yml',
    content: `api_key: ["x/${V}.abc"]\n`,
    catch: true,
    why: 'the file-path carve-out is for the key `tokens` only: a path-shaped value under `api_key` is still a credential',
  },
  {
    id: 'json-tokens-url-with-credentials',
    file: 'conf/settings.json',
    content: `{\n  "tokens": ["https://u:${V}@h/a.json"]\n}\n`,
    catch: true,
    why: 'a URL carrying user:password@ is not a file path even when it ends in an extension',
  },

  {
    id: 'json-tokens-index-pair',
    file: 'packages/venue-hyperliquid/recordings/order-btc-perp.json',
    content: '{\n  "universe": [{ "tokens": [1, 0], "name": "PURR/USDC", "index": 0 }]\n}\n',
    catch: false,
    why: "a venue's spot pair naming its two tokens by index is two small numbers, not a credential",
  },
  {
    id: 'json-tokens-long-number-list',
    file: 'conf/settings.json',
    content: '{\n  "tokens": [12345678, 0]\n}\n',
    catch: true,
    why: 'the index-pair carve-out takes numbers of at most five digits: a longer one may be a PIN or a numeric secret',
  },
  {
    id: 'json-tokens-number-and-secret',
    file: 'conf/settings.json',
    content: `{\n  "tokens": [1, "${V}"]\n}\n`,
    catch: true,
    why: 'ONE string element is enough to keep the list a finding',
  },
  {
    id: 'json-password-index-pair',
    file: 'conf/settings.json',
    content: '{\n  "password": [1, 0]\n}\n',
    catch: true,
    why: 'the index-pair carve-out is for the key `tokens` only',
  },

  {
    id: 'java-credential-literal',
    file: 'src/main/java/com/x/RegisterController.java',
    content: `public class RegisterController {\n    private static final String secretKey = "${V}";\n}\n`,
    catch: true,
    why: 'THE NEW FINDING: a third-party key pair hard-coded in a controller of a published, running jar',
  },
  {
    id: 'java-private-key-field',
    file: 'src/main/java/com/x/GeetestLib.java',
    content: `public class GeetestLib {\n\tprivate String privateKey = "${V}";\n}\n`,
    catch: true,
    why: 'a second copy of a secret the owner is already rotating — rotating the env var does not remove it',
  },
  {
    id: 'java-camelcase-password',
    file: 'src/main/java/com/x/Wallet.java',
    content: `class Wallet {\n    String withdrawWalletPassword = "${V}";\n}\n`,
    catch: true,
    why: 'camelCase identifiers must normalise to the same rule as snake_case keys',
  },
  {
    id: 'ts-api-key-literal',
    file: 'src/client.ts',
    content: `export const apiKey = '${V}';\n`,
    catch: true,
    why: 'TypeScript is source too — the fleet is mostly TypeScript',
  },
  {
    id: 'java-inline-url-in-test',
    file: 'src/test/java/ActClientTest.java',
    content: `public class ActClientTest {\n    public static void main(String[] a) {\n        new ActClient("http://act:${V}@203.0.113.7:8900/rpc");\n    }\n}\n`,
    catch: true,
    why: 'the ACT finding. A test CAN disclose something real by naming a real host, so the URL rule deliberately still runs in test files',
  },
  {
    id: 'ts-test-fixture-secret',
    file: 'src/router.mount.test.ts',
    content: "const SECRET = 'a-bank-mount-test-edge-secret-long-enough';\n",
    catch: false,
    why: 'a credential-shaped constant in a test is a fixture by construction — 29 of 33 identifier hits repo-wide, and the reason the identifier rule skips test files',
  },
  {
    id: 'java-redis-key-prefix',
    file: 'src/main/java/com/x/SysConstant.java',
    content: 'public class SysConstant {\n    public static final String RESET_PASSWORD_CODE_PREFIX = "reset:password:code:";\n}\n',
    catch: false,
    why: 'a Redis key prefix, not a credential — the ends-with rule is what keeps this quiet',
  },
  {
    id: 'java-token-name-field',
    file: 'src/main/java/com/x/SessionStrategy.java',
    content: 'class SessionStrategy {\n    private String tokenName = "x-auth-token";\n}\n',
    catch: false,
    why: 'a header NAME, not a token value. Bare `token` is excluded from the source rule for exactly this',
  },
  {
    id: 'java-assignment-from-call',
    file: 'src/main/java/com/x/Login.java',
    content: 'class Login {\n    void f() {\n        String password = request.getParameter("password");\n    }\n}\n',
    catch: false,
    why: 'assignment FROM something is not a committed literal — only a literal can be committed',
  },
  {
    id: 'comment-with-credential-url',
    file: 'src/main/java/com/x/Doc.java',
    content: '/** URLs carrying inline credentials: scheme://user:password@host */\nclass Doc {}\n',
    catch: false,
    why: "the scan's own doc comment used to fail the scan. Block comments are skipped like // and #",
  },

  {
    id: 'wallet-signing-literal',
    file: 'vendor/exchange/01_wallet_rpc/ect/src/main/java/com/x/EctApi.java',
    content: `class EctApi {\n    public static void main(String[] a) {\n        String txid = api.sendFrom("${V}", "from", "to");\n    }\n}\n`,
    catch: true,
    why: 'THE WORST SHAPE IN THE REPO: a main() that signs a real transfer with a constant. No identifier and no URL to key off',
  },
  {
    id: 'wallet-kafka-send-topic',
    file: 'vendor/exchange/01_wallet_rpc/eth-support/src/main/java/com/x/PaymentHandler.java',
    content: 'class PaymentHandler {\n    void f() {\n        kafkaTemplate.send("wallet-payment-topic", name, json);\n    }\n}\n',
    catch: false,
    why: 'bare send() is a generic verb — excluding it is why the signing rule finds one hit and not three',
  },
  {
    id: 'wallet-withdraw-seed',
    file: 'vendor/exchange/01_wallet_rpc/ect/src/main/resources/application.properties',
    content: `coin.withdraw-wallet=${V}\n`,
    catch: true,
    why: 'the ECT withdrawal seed under a key name that is harmless everywhere else — SECRET_BY_CONVENTION exists for this one line',
  },
  {
    id: 'wallet-withdraw-keystore-filename',
    file: 'vendor/exchange/01_wallet_rpc/eth/src/main/resources/application.properties',
    content: 'coin.withdraw-wallet=UTC--2019-01-01T00-00-00.0Z--abcdef\n',
    catch: false,
    why: 'the SAME key in the ETH family holds a keystore filename. Same name, opposite sensitivity',
  },
  {
    id: 'wallet-keystore-password-env',
    file: 'vendor/exchange/01_wallet_rpc/eth/src/main/resources/application.properties',
    content: 'coin.withdraw-wallet-password=${ETH_WITHDRAW_WALLET_PASSWORD}\n',
    catch: false,
    why: 'the refusal-to-boot shape A1.4 installed across 22 files. Killing this would mean the gate was punishing the fix',
  },

  {
    id: 'dockerfile-env-literal',
    file: 'Dockerfile',
    content: `FROM node:20\nENV API_KEY=${V}\n`,
    catch: true,
    why: '`ENV KEY=value` is `key=value` wearing a prefix. Survived the first mutation run; the leading-keyword strip closed it',
  },
  {
    id: 'dockerfile-env-benign',
    file: 'Dockerfile',
    content: 'FROM node:20\nENV NODE_ENV=production\n',
    catch: false,
    why: 'the only ENV lines in this repo set PATH, NODE_ENV and a port — closing the gap above had to cost nothing here',
  },
  {
    id: 'shell-export-literal',
    file: 'deploy/release.sh',
    content: `#!/bin/sh\nexport API_KEY=${V}\n`,
    catch: true,
    why: 'a deploy script is exactly where a curl credential ends up. Also a first-run survivor',
  },
  {
    id: 'shell-export-benign',
    file: 'deploy/release.sh',
    content: '#!/bin/sh\nexport PLAYWRIGHT_BROWSERS_PATH=/tmp/pw\n',
    catch: false,
    why: 'the real exports in tooling/uiproof/run-pass3.sh must stay quiet',
  },

  {
    id: 'high-entropy-under-innocent-key',
    file: 'svc/application.properties',
    content: 'coin.node-identifier=a3f9c1e8b7d24f6a9e0c5b8d1f4a7c2e\n',
    catch: true,
    why: 'this literal must be refused regardless of the setting name',
  },
  {
    id: 'config-literal',
    file: 'svc/settings.json',
    content: `{\n  "client": "${'ABCdef12'.repeat(4)}",\n  "port": 8080\n}\n`,
    catch: true,
    why: 'JSON punctuation must preserve the same result',
  },
  {
    id: 'config-checksum',
    file: 'svc/application.properties',
    content: `artifact.sha256=${'a1b2'.repeat(16)}\n`,
    catch: false,
    why: 'a build checksum is public metadata',
  },
  {
    id: 'java-env-var-name-constant',
    file: 'src/main/java/com/x/ServiceAuth.java',
    content: 'public final class ServiceAuth {\n    public static final String SECRET_ENV = "INTERNAL_SERVICE_SECRET";\n}\n',
    catch: false,
    why: 'a constant holding the NAME of an environment variable (…_ENV = UPPER_SNAKE) is the pointer the gate asks for, not a secret',
  },
  {
    id: 'java-env-constant-with-real-secret',
    file: 'src/main/java/com/x/ServiceAuth.java',
    content: `public final class ServiceAuth {\n    public static final String SECRET_ENV = "${V}";\n}\n`,
    catch: true,
    why: 'the env-name carve-out needs UPPER_SNAKE: a lower/mixed-case literal behind the same identifier is still a finding',
  },
  {
    id: 'java-env-constant-digit-bearing-upper-snake',
    file: 'src/main/java/com/x/ServiceAuth.java',
    content: `public final class ServiceAuth {\n    public static final String SECRET_ENV = "${DIGIT_BEARING_UPPER_SNAKE}";\n}\n`,
    catch: true,
    why: 'env-var NAMES are letters and underscores only here: a digit-bearing UPPER_SNAKE value is a password that looks like a name',
  },
  {
    id: 'ts-route-path-constant',
    file: 'src/auth/api-key-ownership-route.ts',
    content: "export const API_KEY_OWNERSHIP_PATH = '/internal/api-keys' as const;\n",
    catch: false,
    why: 'a *_PATH constant holding a /-rooted HTTP route is a URL path, not a key',
  },
  {
    id: 'ts-path-constant-with-real-secret',
    file: 'src/auth/api-key-ownership-route.ts',
    content: `export const API_KEY_OWNERSHIP_PATH = '${V}';\n`,
    catch: true,
    why: 'the route carve-out needs a leading slash AND route characters: a credential behind the same identifier is still a finding',
  },
  {
    id: 'ts-path-constant-slash-rooted-secret',
    file: 'src/auth/api-key-ownership-route.ts',
    content: `export const API_KEY_OWNERSHIP_PATH = '/${V}';\n`,
    catch: true,
    why: 'a leading slash is not enough: route segments are lowercase words only, so a slash-rooted credential is still a finding',
  },
  {
    id: 'ts-webhook-path-with-token',
    file: 'src/notify/slack.ts',
    content: `export const SECRET_WEBHOOK_PATH = '${SLACK_WEBHOOK_SHAPED_PATH}';\n`,
    catch: true,
    why: 'a Slack-webhook-shaped path carries its secret in the last segments; mixed-case and digit-bearing segments are not route words',
  },
  {
    id: 'ts-api-token-url-bot-path',
    file: 'src/notify/telegram.ts',
    content: `export const API_TOKEN_URL = '${TELEGRAM_BOT_SHAPED_PATH}';\n`,
    catch: true,
    why: 'a credential-named identifier STARTING with api_token/auth_token is a credential identifier; a Telegram bot path carries its token in the URL',
  },
  {
    id: 'java-password-env-upper-snake-passphrase',
    file: 'src/main/java/com/x/ServiceAuth.java',
    content: `public final class ServiceAuth {\n    ${declaration('public static final String PASSWORD_ENV', 'CORRECT_HORSE_BATTERY_STAPLE')}}\n`,
    catch: true,
    why: 'require a credential setting reference',
  },
  {
    id: 'ts-secret-webhook-url-lowercase-token',
    file: 'src/notify/hooks.ts',
    content: `export const SECRET_WEBHOOK_URL = '${HOOK_ROUTE}';\n`,
    catch: true,
    why: 'require a public resource reference',
  },
  {
    id: 'source-reference-a',
    file: 'src/auth/settings.ts',
    content: declaration('const secretEnvName', 'ALPHA_BRAVO_CHARLIE'),
    catch: true,
    why: 'the same constraint applies to camel case',
  },
  {
    id: 'source-reference-b',
    file: 'src/auth/settings.ts',
    content: declaration('const apiTokenEndpoint', '/events/abcdefghijklmnop'),
    catch: true,
    why: 'the same constraint applies to an endpoint',
  },
  {
    id: 'ts-url-constant-with-versioned-route',
    file: 'src/auth/api-key-routes.ts',
    content: "export const API_KEY_ROTATE_URL = '/v1/api-keys/{keyId}/rotate';\n",
    catch: false,
    why: 'versioned, hyphenated and {param} route segments are still a route, not a key',
  },
  {
    id: 'actions-cache-key',
    file: '.github/actions/test-infra/action.yml',
    alsoTracked: { 'packages/x/pom.xml': '<project/>\n' },
    content:
      "steps:\n  - uses: actions/cache@v6\n    with:\n      path: x/.tools\n      key: java-tools-x-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('packages/x/pom.xml') }}\n",
    catch: false,
    why: 'an actions/cache key built from dash-joined words, runner.os/arch and hashFiles of tracked files is a cache name, not a credential',
  },
  {
    id: 'actions-cache-key-digit-literal',
    file: '.github/actions/test-infra/action.yml',
    alsoTracked: { 'packages/x/pom.xml': '<project/>\n' },
    content: "steps:\n  - with:\n      key: tok3n9xq7-${{ hashFiles('packages/x/pom.xml') }}\n",
    catch: true,
    why: 'the cache-key carve-out allows only lowercase letter words before the expressions: a digit-bearing lowercase credential is still a finding',
  },
  {
    id: 'actions-cache-key-secret-as-hashfiles-path',
    file: '.github/actions/test-infra/action.yml',
    content: `steps:\n  - with:\n      key: tools-\${{ hashFiles('${V}') }}\n`,
    catch: true,
    why: 'every hashFiles argument must be a file the repo tracks: a credential written as the "path" is still a finding',
  },
  {
    id: 'actions-cache-key-without-hashfiles',
    file: '.github/actions/test-infra/action.yml',
    content: 'steps:\n  - with:\n      key: tools-${{ runner.os }}\n',
    catch: true,
    why: 'the carve-out needs at least one hashFiles: a bare `key` with only a runner expression is outside it',
  },
  {
    id: 'actions-cache-key-input-reference',
    file: '.github/workflows/build.yml',
    alsoTracked: { 'packages/x/pom.xml': '<project/>\n' },
    content: "jobs:\n  b:\n    steps:\n      - with:\n          key: tools-${{ inputs.token }}-${{ hashFiles('packages/x/pom.xml') }}\n",
    catch: true,
    why: 'only runner.os, runner.arch and hashFiles expressions are a cache key: an inputs reference behind `key` is still a finding',
  },
  {
    id: 'actions-cache-key-per-commit',
    file: '.github/workflows/ci.yml',
    content:
      'steps:\n  - with:\n      key: turbo-build-${{ runner.os }}-${{ github.sha }}\n      restore-keys: turbo-build-${{ runner.os }}-\n',
    catch: false,
    why: 'a cache saved once per commit names it by github.sha, the public commit id, and restores by its dash-ended prefix',
  },
  {
    id: 'actions-cache-key-other-github-expression',
    file: '.github/workflows/ci.yml',
    content: 'steps:\n  - with:\n      key: tools-${{ github.token }}\n',
    catch: true,
    why: 'github.sha is the only github expression a cache key may hold: github.token behind `key` is still a finding',
  },
  {
    id: 'actions-cache-restore-keys-literal',
    file: '.github/workflows/ci.yml',
    content: 'steps:\n  - with:\n      restore-keys: tok3n9xq7-\n',
    catch: true,
    why: 'a restore-keys prefix is lowercase letter words and runner expressions only: a digit-bearing literal is still a finding',
  },
  {
    id: 'cache-restore-keys-outside-github',
    file: 'tooling/infra/tls.yml',
    content: 'tls:\n  restore-keys: turbo-build-\n',
    catch: true,
    why: 'the restore-keys carve-out applies under .github/ only',
  },
  {
    id: 'cache-key-shape-outside-github',
    file: 'tooling/infra/tls.yml',
    alsoTracked: { 'packages/x/pom.xml': '<project/>\n' },
    content: "tls:\n  key: java-tools-${{ hashFiles('packages/x/pom.xml') }}\n",
    catch: true,
    why: 'the cache-key carve-out applies under .github/ only: the same shape in any other config is still a finding',
  },
  {
    id: 'actions-step-output-with-secret-fallback',
    file: '.github/workflows/review.yml',
    content: 'jobs:\n  r:\n    steps:\n      - env:\n          READ_TOKEN: ${{ steps.mint.outputs.token || secrets.READ_TOKEN }}\n',
    catch: false,
    why: "a minted token's step output, falling back to a secret: every operand is a reference, none a literal (project-state #1571)",
  },
  {
    id: 'actions-step-output-with-literal-fallback',
    file: '.github/workflows/review.yml',
    content: `jobs:\n  r:\n    steps:\n      - env:\n          READ_TOKEN: \${{ steps.mint.outputs.token || '${V}' }}\n`,
    catch: true,
    why: 'a quoted literal as the fallback is a committed credential, whatever reference stands before it',
  },
];

function cliSmokeCheck() {
  const repo = mkdtempSync(join(tmpdir(), 'secret-scan-cli-smoke-'));
  const git = (args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe', encoding: 'utf8' });
  const runCli = (args = []) =>
    spawnSync(process.execPath, [SCAN, ...args], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, SECRET_SCAN_NO_REGISTER: '1' },
    });
  const expectPlantedCatch = (res, label) => {
    const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    if (res.status !== 1) return `${label}: expected exit 1, got ${res.status} (${out.trim()})`;
    if (!out.includes('SECRET SCAN FAILED') || !out.includes('[committed-credential]'))
      return `${label}: exited 1 without expected SECRET SCAN FAILED / [committed-credential] proof marker (${out.trim()})`;
    return null;
  };
  const expectCleanScan = (res, label, expectedFiles) => {
    const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    if (res.status !== 0) return `${label}: expected exit 0, got ${res.status} (${out.trim()})`;
    if (!out.includes('✓ secret-scan clean') || !out.includes(`${expectedFiles} tracked config file(s)`))
      return `${label}: exited 0 without expected clean proof marker for ${expectedFiles} config file(s) (${out.trim()})`;
    return null;
  };
  try {
    // Independent import guard check: importing secret-scan.mjs in a fresh process must export scanFiles
    // without prematurely calling main() / process.exit(0).
    const importProbe = spawnSync(
      process.execPath,
      [
        '-e',
        'import(process.env.SECRET_SCAN_URL).then((m) => { if (typeof m.scanFiles !== "function") process.exit(2); console.log("SECRET_SCAN_IMPORT_OK"); });',
      ],
      {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, SECRET_SCAN_NO_REGISTER: '1', SECRET_SCAN_URL: pathToFileURL(SCAN).href },
      },
    );
    if (importProbe.status !== 0 || !(importProbe.stdout ?? '').includes('SECRET_SCAN_IMPORT_OK')) {
      return `importing secret-scan.mjs exited prematurely or did not export scanFiles (status=${importProbe.status}, stderr=${(importProbe.stderr ?? '').trim()})`;
    }

    git(['init', '-q']);
    const abs = join(repo, 'svc/application.properties');
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, `server.port=8080\nspring.redis.password=${V}\n`, 'utf8');
    git(['add', '-A', '-f']);

    let err = expectPlantedCatch(runCli(), 'CLI full-repo planted credential');
    if (err) return err;
    err = expectPlantedCatch(runCli(['--files', 'svc/application.properties']), 'CLI --files planted credential');
    if (err) return err;

    writeFileSync(abs, 'server.port=8080\nspring.redis.password=${COINEX_REDIS_PASSWORD}\n', 'utf8');
    git(['add', '-A', '-f']);
    err = expectCleanScan(runCli(), 'CLI full-repo clean placeholder', 1);
    if (err) return err;
    err = expectCleanScan(runCli(['--files', 'svc/application.properties']), 'CLI --files clean placeholder', 1);
    if (err) return err;

    const pom = join(repo, 'packages/x/pom.xml');
    const wf = join(repo, '.github/workflows/ci.yml');
    mkdirSync(dirname(pom), { recursive: true });
    mkdirSync(dirname(wf), { recursive: true });
    writeFileSync(pom, '<project/>\n', 'utf8');
    writeFileSync(wf, "steps:\n  - with:\n      key: java-tools-${{ hashFiles('packages/x/pom.xml') }}\n", 'utf8');
    git(['add', '-A', '-f']);
    err = expectCleanScan(runCli(['--files', '.github/workflows/ci.yml']), 'CLI --files lazy hashFiles tracked path', 1);
    if (err) return err;

    writeFileSync(wf, "steps:\n  - with:\n      key: java-tools-${{ hashFiles('packages/x/untracked.xml') }}\n", 'utf8');
    err = expectPlantedCatch(runCli(['--files', '.github/workflows/ci.yml']), 'CLI --files lazy hashFiles untracked path');
    if (err) return err;

    return null;
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

// Run independent CLI subprocess smoke tests BEFORE importing secret-scan.mjs so a broken
// entrypoint guard or premature process.exit(0) in secret-scan.mjs cannot silently pass this suite.
const cliError = cliSmokeCheck();
if (cliError) {
  console.error(`\n  ✖ CLI smoke test failed: ${cliError}\n`);
  process.exit(1);
}

const { scanFiles } = await import('./secret-scan.mjs');

function lazyTrackedCheck() {
  let trackedCalls = 0;
  const lazyRes = scanFiles({
    filesToScan: new Set(['svc/application.properties']),
    trackedFiles: () => {
      trackedCalls++;
      return new Set();
    },
    readContent: () => `spring.redis.password=${V}\n`,
    noRegister: true,
    scoped: true,
  });
  if (trackedCalls !== 0) return `scanFiles loaded trackedFiles ${trackedCalls} time(s) for a non-.github/ --files scan`;
  if (lazyRes.unregistered.length === 0) return 'scanFiles with lazy trackedFiles missed a planted credential';
  return null;
}

function scanFails(mutant) {
  const files = new Map([[mutant.file, mutant.content]]);
  for (const [rel, content] of Object.entries(mutant.alsoTracked ?? {})) files.set(rel, content);
  const { unregistered, staleRegisterEntries } = scanFiles({ files, noRegister: true });
  return unregistered.length > 0 || staleRegisterEntries.length > 0;
}

const lazyError = lazyTrackedCheck();

const survivors = [];
const falsePositives = [];

for (const m of MUTANTS) {
  const failed = scanFails(m);
  if (m.catch && !failed) survivors.push(m);
  if (!m.catch && failed) falsePositives.push(m);
}

const shouldCatch = MUTANTS.filter((m) => m.catch === true);
const shouldPass = MUTANTS.filter((m) => m.catch === false);
const killed = shouldCatch.length - survivors.length;
const clean = shouldPass.length - falsePositives.length;
const pct = (n, d) => (d === 0 ? '100.0' : ((n / d) * 100).toFixed(1));

const countMismatch = shouldCatch.length + shouldPass.length !== MUTANTS.length;
const failed = survivors.length > 0 || falsePositives.length > 0 || lazyError !== null || countMismatch;
const verbose = failed || process.argv.includes('--verbose');

if (verbose) {
  console.log('\n  secret-scan mutation test\n');
  console.log(`  detection       ${killed}/${shouldCatch.length} planted defects caught   (${pct(killed, shouldCatch.length)}%)`);
  console.log(
    `  false positives ${falsePositives.length}/${shouldPass.length} correct files rejected   (${pct(clean, shouldPass.length)}% clean)`,
  );
}

if (lazyError) console.error(`  ✖ lazy tracked-files check failed: ${lazyError}\n`);
if (survivors.length > 0) {
  console.error(`  ✖ ${survivors.length} planted defect(s) SURVIVED — the gate is blind to these:\n`);
  for (const m of survivors) console.error(`      [${m.id}] ${m.file}\n        ${m.why}\n`);
}
if (falsePositives.length > 0) {
  console.error(`  ✖ ${falsePositives.length} correct file(s) were REJECTED — this is how a gate gets disabled:\n`);
  for (const m of falsePositives) console.error(`      [${m.id}] ${m.file}\n        ${m.why}\n`);
}

if (failed) process.exit(1);
console.log(
  `✓ secret-scan mutation test — ${killed}/${shouldCatch.length} planted defects caught, ` +
    `${falsePositives.length} false positive(s) across ${shouldPass.length} correct files (+ CLI smoke)`,
);
