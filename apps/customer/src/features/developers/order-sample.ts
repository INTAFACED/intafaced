import { API_VERSION_HEADER, LATEST_API_VERSION } from '@intafaced/contracts/api-versions';
import { API_KEY_ENV } from '../../shared/api-key-env';

const { key: KEY, signingSecret: SECRET } = API_KEY_ENV;

export const SAMPLE_LANGUAGES = ['curl', 'python', 'js'] as const;
export type SampleLanguage = (typeof SAMPLE_LANGUAGES)[number];

const curl = (base: string) => `# Place an order with your own id. A repeat returns the first outcome.
BASE=${base}
call() {
  T=$(date +%s); N=$(openssl rand -hex 16)
  B=$(printf %s "$2" | openssl dgst -sha256 -r | cut -d' ' -f1)
  S=$(printf 'INTAFACED-REQ-V1\\nPOST\\n%s\\n%s\\n%s\\n%s' "$1" "$T" "$N" "$B" |
    openssl dgst -sha256 -hmac "$${SECRET}" -r | cut -d' ' -f1)
  curl -X POST "$BASE$1" -d "$2" \\
    -H "Authorization: Bearer $${KEY}" \\
    -H "Idempotency-Key: grid-148-01" \\
    -H "Content-Type: application/json" \\
    -H "${API_VERSION_HEADER}: ${LATEST_API_VERSION}" \\
    -H "x-intafaced-request-timestamp: $T" \\
    -H "x-intafaced-request-nonce: $N" \\
    -H "x-intafaced-request-signature: $S"
}

# 1. Prepare it. $WALLET is your own trading wallet, in lower case.
call /api/v1/venue/prepare '{"owner":"'$WALLET'",
  "signer":{"role":"owner","address":"'$WALLET'"},
  "intent":{"kind":"place_order","symbol":"BTC-USDC","side":"buy",
    "type":"limit","amount":"0.001","price":"30000",
    "timeInForce":"GTC","reduceOnly":false,"builderFee":null}}'

# 2. Sign prepared.typedData with that wallet, then send it.
call /api/v1/venue/submit '{"signature":{"digest":"'$DIGEST'",
  "signature":"'$SIGNATURE'","signedBy":"'$WALLET'"}}'`;

const python = (base: string) => `# Place an order with your own id. A repeat returns the first outcome.
import hashlib, hmac, json, os, secrets, time
import requests
from eth_account import Account

BASE = "${base}"
wallet = Account.from_key(os.environ["WALLET_PRIVATE_KEY"])
owner = wallet.address.lower()

def call(path, body):
    raw = json.dumps(body)
    at, nonce = str(int(time.time())), secrets.token_hex(16)
    digest = hashlib.sha256(raw.encode()).hexdigest()
    text = "\\n".join(["INTAFACED-REQ-V1", "POST", path, at, nonce, digest])
    secret = os.environ["${SECRET}"].encode()
    reply = requests.post(BASE + path, data=raw, headers={
        "Authorization": "Bearer " + os.environ["${KEY}"],
        "Idempotency-Key": "grid-148-01",
        "Content-Type": "application/json",
        "${API_VERSION_HEADER}": "${LATEST_API_VERSION}",
        "x-intafaced-request-timestamp": at,
        "x-intafaced-request-nonce": nonce,
        "x-intafaced-request-signature":
            hmac.new(secret, text.encode(), hashlib.sha256).hexdigest(),
    })
    reply.raise_for_status()
    return reply.json()

prepared = call("/api/v1/venue/prepare", {
    "owner": owner,
    "signer": {"role": "owner", "address": owner},
    "intent": {"kind": "place_order", "symbol": "BTC-USDC", "side": "buy",
               "type": "limit", "amount": "0.001", "price": "30000",
               "timeInForce": "GTC", "reduceOnly": False, "builderFee": None},
})["prepared"]
signed = wallet.sign_typed_data(full_message=prepared["typedData"])
print(call("/api/v1/venue/submit", {"signature": {
    "digest": prepared["digest"],
    "signature": "0x" + signed.signature.hex().removeprefix("0x"),
    "signedBy": owner,
}}))`;

const js = (base: string) => `// Place an order with your own id. A repeat returns the first outcome.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';

const BASE = '${base}';
const env = process.env;
const wallet = privateKeyToAccount(env.WALLET_PRIVATE_KEY);
const owner = wallet.address.toLowerCase();

async function call(path, body) {
  const raw = JSON.stringify(body);
  const at = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(16).toString('hex');
  const digest = createHash('sha256').update(raw).digest('hex');
  const text = ['INTAFACED-REQ-V1', 'POST', path, at, nonce, digest].join('\\n');
  const reply = await fetch(BASE + path, {
    method: 'POST',
    body: raw,
    headers: {
      authorization: 'Bearer ' + env.${KEY},
      'idempotency-key': 'grid-148-01',
      'content-type': 'application/json',
      '${API_VERSION_HEADER}': '${LATEST_API_VERSION}',
      'x-intafaced-request-timestamp': at,
      'x-intafaced-request-nonce': nonce,
      'x-intafaced-request-signature':
        createHmac('sha256', env.${SECRET}).update(text).digest('hex'),
    },
  });
  if (!reply.ok) throw new Error(await reply.text());
  return reply.json();
}

const { prepared } = await call('/api/v1/venue/prepare', {
  owner,
  signer: { role: 'owner', address: owner },
  intent: { kind: 'place_order', symbol: 'BTC-USDC', side: 'buy', type: 'limit',
    amount: '0.001', price: '30000', timeInForce: 'GTC',
    reduceOnly: false, builderFee: null },
});
const signature = await wallet.signTypedData(prepared.typedData);
console.log(await call('/api/v1/venue/submit', {
  signature: { digest: prepared.digest, signature, signedBy: owner },
}));`;

const SAMPLES: Record<SampleLanguage, (base: string) => string> = { curl, python, js };

export const orderSample = (language: SampleLanguage, base: string): string => SAMPLES[language](base);
