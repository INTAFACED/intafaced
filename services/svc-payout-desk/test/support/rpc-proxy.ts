import { createServer, type Server } from 'node:http';

export interface RpcCall {
  id: number;
  method: string;
  params: unknown[];
}
/**
 * `lose the answer`: the node does what it was asked and we hear an error. `empty`: the logs of that range, without any entry.
 * `nothing there`: no code, or no data. `odd error`: one that reads as if the contract itself had refused.
 * `a contract` and `good signature`: what a node says that wants to let somebody in with a signature that is none.
 */
export type Fault = 'hang' | 'fail' | 'empty' | 'lose the answer' | 'nothing there' | 'odd error' | 'a contract' | 'good signature';

/** Stands between the service and the local chain, and can fail or lie for the calls a test picks. */
export class RpcProxy {
  url = '';
  /** What to do with a call. Undefined passes it on. */
  rule: (call: RpcCall, raw: string) => Fault | undefined = () => undefined;
  private server: Server | undefined;

  constructor(private readonly target: string) {}

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      req.on('end', async () => {
        const call = JSON.parse(body) as RpcCall;
        const verdict = this.rule(call, body.toLowerCase());
        if (verdict === 'hang') return;
        if (verdict === 'fail') return void res.writeHead(503).end('busy');
        if (verdict === 'a contract' || verdict === 'good signature')
          return void res
            .writeHead(200, { 'content-type': 'application/json' })
            .end(
              JSON.stringify({ jsonrpc: '2.0', id: call.id, result: verdict === 'a contract' ? '0x6000' : `0x1626ba7e${'0'.repeat(56)}` }),
            );
        if (verdict === 'nothing there' || verdict === 'odd error') {
          const answer =
            verdict === 'odd error' ? { error: { code: -32000, message: 'invalid state, could not decode' } } : { result: '0x' };
          return void res
            .writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify({ jsonrpc: '2.0', id: call.id, ...answer }));
        }
        if (verdict === 'empty')
          return void res
            .writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result: [] }));
        try {
          const answer = await fetch(this.target, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
            signal: AbortSignal.timeout(60_000),
          });
          const text = await answer.text();
          if (verdict === 'lose the answer') return void res.writeHead(503).end('busy');
          res.writeHead(answer.status, { 'content-type': 'application/json' }).end(text);
        } catch {
          res.writeHead(502).end();
        }
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    const address = this.server.address();
    if (typeof address === 'object' && address) this.url = `http://127.0.0.1:${address.port}`;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }
}
