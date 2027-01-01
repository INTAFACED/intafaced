import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { recoverTypedDataAddress } from 'viem';
import type { CircleCall } from '../circle-deposit.js';
import type { CirclePermission, OwnerWallet } from './wallet.js';

interface Ask {
  readonly id: number;
  readonly words: string;
  readonly chainId: number;
  readonly method: 'eth_signTypedData_v4' | 'eth_sendTransaction';
  readonly params: readonly unknown[];
}

const DOMAIN = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

/** A wallet signs typed data only if it is told what the domain is made of. Big numbers go over as text, which every wallet reads. */
function forWallet(typed: unknown): { readonly text: string; readonly chainId: number } {
  const all: Record<string, unknown> = { ...Object(typed) };
  const text = JSON.stringify({ ...all, types: { EIP712Domain: DOMAIN, ...Object(all.types) } }, (_, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
  return { text, chainId: Number(Object(all.domain).chainId) };
}

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>First trade</title>
<style>body{background:#0b0c0e;color:#e6e7ea;font:16px/1.5 system-ui;max-width:34rem;margin:15vh auto;padding:0 1rem}
button{font:inherit;color:inherit;background:none;border:1px solid #5a5f6a;border-radius:8px;padding:.6rem 1.2rem}button[hidden]{display:none}
small{color:#9aa0ab;overflow-wrap:anywhere}</style>
<p id="words" role="status">Connect the wallet whose account it is.</p><p><button id="go">Connect</button></p><small id="who"></small>
<script type="module">
const at=location.pathname,el=(id)=>document.getElementById(id),[words,go,who]=[el('words'),el('go'),el('who')];
const post=(body)=>fetch(at+'/answer',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
const pressed=()=>new Promise((done)=>{go.hidden=false;go.onclick=()=>{go.hidden=true;done()}});
const wallet=window.ethereum;
if(!wallet)words.textContent='This browser has no wallet. Open this page in the browser that has it.',go.hidden=true;
else{
  const {owner}=await (await fetch(at+'/ask')).json();who.textContent=owner;await pressed();
  let last=0;
  for(;;){
    const {ask}=await (await fetch(at+'/ask')).json().catch(()=>({ask:null}));
    if(!ask||ask.id<=last){if(!ask)words.textContent='Waiting for the next step.';await new Promise((d)=>setTimeout(d,700));continue}
    words.textContent=ask.words;go.textContent='Open the wallet';await pressed();
    try{
      const [account]=await wallet.request({method:'eth_requestAccounts'});
      if(account.toLowerCase()!==owner)throw new Error('The wallet shows '+account+'. Choose '+owner+'.');
      await wallet.request({method:'wallet_switchEthereumChain',params:[{chainId:'0x'+ask.chainId.toString(16)}]});
      const result=await wallet.request({method:ask.method,params:ask.params});
      last=ask.id;await post({id:ask.id,result});
    }catch(error){words.textContent=error.message;await new Promise((d)=>setTimeout(d,2500))}
  }
}
</script></html>`;

/** The owner's own wallet, asked on a page of this computer. No key comes near this program. */
export async function walletOnPage({
  owner,
  port,
  say,
}: {
  owner: string;
  port: number;
  say: (line: string) => void;
}): Promise<OwnerWallet> {
  const address = owner.toLowerCase();
  const path = `/${randomBytes(16).toString('hex')}`;
  let waiting: { readonly ask: Ask; readonly answered: (result: string) => void } | null = null;
  let last = 0;
  const server = http.createServer((req, res) => {
    const answer = (status: number, type: string, body: string) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
      res.end(body);
    };
    const json = (body: unknown) => answer(200, 'application/json', JSON.stringify(body));
    if (req.method === 'GET' && req.url === path) return answer(200, 'text/html; charset=utf-8', PAGE);
    if (req.method === 'GET' && req.url === `${path}/ask`) return json({ owner: address, ask: waiting?.ask ?? null });
    if (req.method !== 'POST' || req.url !== `${path}/answer`) return answer(404, 'text/plain', 'not here');
    let text = '';
    req.on('data', (part: Buffer) => {
      text += part.toString('utf8');
      if (text.length > 10_000) req.destroy();
    });
    req.on('end', () => {
      try {
        const said: unknown = JSON.parse(text);
        const { id, result }: Record<string, unknown> = { ...Object(said) };
        if (waiting !== null && id === waiting.ask.id && typeof result === 'string' && /^0x[0-9a-fA-F]+$/.test(result)) {
          const { answered } = waiting;
          waiting = null;
          answered(result);
        }
        json({});
      } catch {
        answer(400, 'text/plain', 'not read');
      }
    });
  });
  await new Promise<void>((done, failed) => {
    server.once('error', failed);
    server.listen(port, '127.0.0.1', () => done());
  });
  server.unref();
  const listens = server.address();
  const at = typeof listens === 'object' && listens !== null ? listens.port : port;
  say(`open this page in the browser that has the wallet: http://127.0.0.1:${at}${path}`);
  const asked = (ask: Omit<Ask, 'id'>): Promise<string> =>
    new Promise((answered) => {
      last += 1;
      waiting = { ask: { ...ask, id: last }, answered };
      say(`  >>  in the wallet: ${ask.words}`);
    });
  const signed = (typed: unknown, words: string) => {
    const { text, chainId } = forWallet(typed);
    return asked({ words, chainId, method: 'eth_signTypedData_v4', params: [address, text] });
  };
  return {
    address,
    signAction: (prepared, words) => signed(prepared.typedData, words),
    signPermission: async (permission: CirclePermission, words) => {
      const signature = await signed(permission, words);
      const by = await recoverTypedDataAddress({
        ...permission,
        message: {
          ...permission.message,
          value: BigInt(permission.message.value),
          validAfter: 0n,
          validBefore: BigInt(permission.message.validBefore),
        },
        signature: `0x${signature.slice(2)}`,
      });
      if (by.toLowerCase() !== address) throw new Error(`the permission was signed by ${by}, not ${address}`);
      return signature;
    },
    send: (call: CircleCall, chainId, words) =>
      asked({ words, chainId, method: 'eth_sendTransaction', params: [{ from: address, to: call.to, data: call.data, value: '0x0' }] }),
  };
}
