// Whether a simulated iPhone makes and uses a passkey in Safari at all.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { iphone, leadHere, until } from './iphone.mjs';

const HOST = 'beta.intafaced.com';
const out = path.resolve(process.argv[2]);
mkdirSync(out, { recursive: true });
const [key, cert] = ['key.pem', 'cert.pem'].map((f) => path.join(out, '..', f));
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '2',
    '-keyout',
    key,
    '-out',
    cert,
    '-subj',
    `/CN=${HOST}`,
    '-addext',
    `subjectAltName=DNS:${HOST}`,
    '-addext',
    'extendedKeyUsage=serverAuth',
    '-addext',
    'basicConstraints=critical,CA:TRUE',
  ],
  { stdio: 'ignore' },
);
const heard = [];
const page = `<!doctype html><meta name=viewport content="width=device-width"><body style="font:20px system-ui"><button id=m>Make</button> <button id=u>Use</button><p id=s></p><script>
const tell=(w)=>{s.textContent=w;fetch('/said',{method:'POST',body:w})};let id;const r=()=>crypto.getRandomValues(new Uint8Array(32));tell('open');
m.onclick=async()=>{try{const c=await navigator.credentials.create({publicKey:{rp:{name:'T'},user:{id:r(),name:'wallet',displayName:'w'},challenge:r(),pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{residentKey:'required',userVerification:'required'}}});id=c.rawId;tell('made')}catch(e){tell('no '+e)}};
u.onclick=async()=>{try{await navigator.credentials.get({publicKey:{challenge:r(),allowCredentials:[{type:'public-key',id}],userVerification:'required'}});tell('used')}catch(e){tell('no '+e)}}</script>`;
const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, async (req, res) => {
  if (req.method === 'POST') {
    let b = '';
    for await (const c of req) b += c;
    heard.push(b);
    console.log(`page: ${b}`);
    return res.end();
  }
  res.writeHead(200, { 'content-type': 'text/html' }).end(page);
});
await new Promise((d) => server.listen(0, '127.0.0.1', d));
await leadHere(HOST, server.address().port);
const began = Date.now();
const phone = await iphone({ cert });
console.log(`${phone.name}, ready after ${Math.round((Date.now() - began) / 1000)} s`);
const trouble = async (name) => {
  await phone.snap(path.join(out, `${name}.png`)).catch(console.log);
  for (const app of ['com.apple.mobilesafari', 'com.apple.springboard'])
    writeFileSync(path.join(out, `${name}-${app}.txt`), await phone.screen(app).catch(String));
};
try {
  // A tag as our till holds it out, made by hand here: https://beta.intafaced.com/pay/sale_number_0001
  const link = 'beta.intafaced.com/pay/sale_number_0001#to=0x00000000000000000000000000000000000000a1';
  const hex = Buffer.concat([Buffer.from([0xd1, 1, link.length + 1, 0x55, 4]), Buffer.from(link)]).toString('hex');
  console.log(`Apple reads: ${await phone.tag(hex).catch((e) => e.message)}`);
  await phone.open(`https://${HOST}/`);
  await until('the page', () => heard.includes('open'), 60_000);
  await wait(2000);
  await trouble('1-open');
  for (const [button, word] of [
    ['Make', 'made'],
    ['Use', 'used'],
  ]) {
    await phone.press(button);
    await wait(4000);
    await trouble(`2-${button}-asked`);
    await phone.press('Continue', { app: 'com.apple.springboard', seconds: 5 }).catch(async (e) => {
      console.log(e.message);
      await phone.press('Continue', { seconds: 3 }).catch((e2) => console.log(e2.message));
    });
    await wait(1500);
    await phone.face();
    await until(word, () => heard.includes(word), 20_000).catch((e) => console.log(e.message));
    await trouble(`3-${button}-after`);
  }
} finally {
  await trouble('9-end').catch(() => {});
  await phone.end();
}
console.log(heard.join(' | '));
process.exit(heard.includes('used') ? 0 : 1);
