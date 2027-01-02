import { randomBytes } from 'node:crypto';
import http from 'node:http';

/** One question to the wallet, as the browser's wallet takes it. */
export interface WalletAsk {
  /** What it is, for the person, before the wallet opens. */
  readonly words: string;
  /** A longer text beside it, word for word what is signed. */
  readonly more?: string;
  /** The network the wallet has to stand on. Null: it doesn't matter. */
  readonly chainId: number | null;
  readonly method: 'eth_signTypedData_v4' | 'eth_sendTransaction' | 'personal_sign';
  readonly params: readonly unknown[];
}

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>INTAFACED</title>
<style>body{background:#0b0c0e;color:#e6e7ea;font:16px/1.5 system-ui;max-width:34rem;margin:15vh auto;padding:0 1rem}
button{font:inherit;color:inherit;background:none;border:1px solid #5a5f6a;border-radius:8px;padding:.6rem 1.2rem}button[hidden]{display:none}
pre{white-space:pre-wrap;font:14px/1.6 ui-monospace,monospace;overflow-wrap:anywhere}small{color:#9aa0ab;overflow-wrap:anywhere}</style>
<p id="words" role="status">Connect the wallet whose account it is.</p><pre id="more"></pre><p><button id="go">Connect</button></p><small id="who"></small>
<script type="module">
const at=location.pathname,el=(id)=>document.getElementById(id),[words,go,who,more]=[el('words'),el('go'),el('who'),el('more')];
const wait=(ms)=>new Promise((d)=>setTimeout(d,ms));
const pressed=()=>new Promise((done)=>{go.hidden=false;go.onclick=()=>{go.hidden=true;done()}});
// A question that got no answer is asked again. The wallet is not: what it said is kept until the program has it, over a reload too.
const reach=async(path,init)=>{
  for(;;){
    const r=await fetch(at+path,init).catch(()=>null);
    if(r&&r.status!==404)return r;
    words.textContent=r?'This page is over. If the window names a new address, open that one.':'No answer from the program. If the window says done or stopped, this page is finished. If not, it goes on by itself once the connection is back, and nothing is sent twice.';
    await wait(1500);
  }
};
const hand=async(answer)=>{
  sessionStorage.setItem(at,JSON.stringify(answer));
  await reach('/answer',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(answer)});
};
const wallet=window.ethereum;
if(!wallet)words.textContent='This browser has no wallet. Open this page in the browser that has it.',go.hidden=true;
else{
  const {owner}=await (await reach('/ask')).json(),kept=JSON.parse(sessionStorage.getItem(at)??'null');
  let last=kept?.id??0;
  if(kept)await hand(kept);
  who.textContent=owner;words.textContent='Connect the wallet whose account it is.';await pressed();
  for(;;){
    const {ask}=await reach('/ask').then((r)=>r.json()).catch(()=>({ask:null}));
    if(!ask||ask.id<=last){words.textContent='Waiting for the next step.';await wait(700);continue}
    words.textContent=ask.words;more.textContent=ask.more??'';go.textContent='Open the wallet';await pressed();
    try{
      const [account]=await wallet.request({method:'eth_requestAccounts'});
      if(account.toLowerCase()!==owner)throw new Error('The wallet shows '+account+'. Choose '+owner+'.');
      if(ask.chainId)await wallet.request({method:'wallet_switchEthereumChain',params:[{chainId:'0x'+ask.chainId.toString(16)}]});
      const result=await wallet.request({method:ask.method,params:ask.params});
      last=ask.id;more.textContent='';await hand({id:ask.id,result});
    }catch(error){words.textContent=error.message;await wait(2500)}
  }
}
</script></html>`;

/** A wallet in its owner's own browser, asked on a page of this computer. No key comes near this program, and nobody can guess the page's name. */
export async function walletPage({ owner, port, say }: { owner: string; port: number; say: (line: string) => void }) {
  const address = owner.toLowerCase();
  const path = `/${randomBytes(16).toString('hex')}`;
  let waiting: { readonly ask: WalletAsk & { readonly id: number }; readonly answered: (result: string) => void } | null = null;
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
  const listens = server.address();
  const at = typeof listens === 'object' && listens !== null ? listens.port : port;
  say(`open this page in the browser that has the wallet: http://127.0.0.1:${at}${path}`);
  return {
    address,
    ask: (ask: WalletAsk): Promise<string> =>
      new Promise((answered) => {
        last += 1;
        waiting = { ask: { ...ask, id: last }, answered };
        say(`  >>  in the wallet: ${ask.words}`);
      }),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
