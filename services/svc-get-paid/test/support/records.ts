import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { recordResultSchema, recordSchema, type RecordResult, type TraderRecord } from '@intafaced/trader-record-contract';
import { freePort } from '@intafaced/feature-test-kit';

const FILE = new URL('../../../svc-trader-record/example/record.json', import.meta.url);
const file: { record: { address: string; result: unknown } } = JSON.parse(readFileSync(FILE, 'utf8'));
/** What svc-trader-record itself gives as its example. */
export const EXAMPLE = { address: file.record.address, result: recordResultSchema.parse(file.record.result) };

export type Says = { readonly state: 'reading' } | { readonly state: 'failed'; readonly failure: TraderRecord['failure'] } | RecordResult;
/** svc-trader-record as far as it is asked here, by its own contract: it answers the same question with the same record, and deletes for its key alone. */
export class Records {
  readonly there = new Map<string, { readonly address: string; readonly key: string; readonly deleteKey: string }>();
  readonly asked: { readonly address: string; readonly body: string }[] = [];
  readonly deleted: string[] = [];
  /** What it says about a wallet. Left out: it is still reading. */
  readonly says = new Map<string, Says>();
  /** It can't be reached, or refuses new ones with this. */
  refuses: number | null = null;
  /** The answer to the next question gets lost after it was heard. */
  loses = false;
  private constructor(
    readonly url: string,
    private readonly server: Server,
  ) {}

  static async start(): Promise<Records> {
    const port = await freePort();
    const server = createServer();
    const records = new Records(`http://127.0.0.1:${port}`, server);
    server.on('request', (req, res) => {
      const say = (status: number, body: unknown) =>
        void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      let text = '';
      req.on('data', (some) => (text += String(some)));
      req.on('end', () => {
        const [, , , id = '', what] = (req.url ?? '').split('/');
        if (req.method === 'POST' && id === '') {
          if (records.refuses !== null) return say(records.refuses, { code: 'trader_record.busy' });
          const key = String(req.headers['idempotency-key']);
          const { address }: { address: string } = JSON.parse(text);
          const known = [...records.there].find(([, one]) => one.key === key)?.[0];
          const made = known ?? randomUUID();
          if (known === undefined) {
            records.asked.push({ address, body: text });
            records.there.set(made, { address, key, deleteKey: randomUUID().replaceAll('-', '').repeat(2) });
          }
          if (records.loses) {
            records.loses = false;
            return void req.socket.destroy();
          }
          return say(200, { ...records.view(made), deleteKey: records.there.get(made)?.deleteKey });
        }
        const one = records.there.get(id);
        if (one === undefined) return say(404, { code: 'trader_record.record_not_found' });
        if (what !== 'delete') return say(200, records.view(id));
        const { deleteKey }: { deleteKey?: string } = JSON.parse(text);
        if (deleteKey !== one.deleteKey) return say(403, { code: 'trader_record.delete_key_wrong' });
        records.there.delete(id);
        records.deleted.push(id);
        return say(200, { left: 'nothing', says: 'Deleted.' });
      });
    });
    await new Promise<void>((ready) => server.listen(port, '127.0.0.1', ready));
    return records;
  }
  private view(id: string): TraderRecord {
    const address = this.there.get(id)?.address ?? '';
    const now = this.says.get(address) ?? { state: 'reading' as const };
    const isResult = 'signable' in now;
    return recordSchema.parse({
      id,
      address,
      state: isResult ? 'ready' : now.state,
      followed: false,
      followedSince: null,
      deletedBy: 'key',
      progress: { step: 'trades', trades: 0, funding: 0, transfers: 0, readTo: null, minutesLeft: null, isBesideOthers: false },
      failure: !isResult && now.state === 'failed' ? now.failure : null,
      result: isResult ? now : null,
    });
  }
  /** The example, as if it had been read today and had come to this much. */
  result(together: string, more: Partial<RecordResult> = {}): RecordResult {
    const { result } = EXAMPLE;
    const to = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
    return { ...result, to, totals: { ...result.totals, perps: { ...result.totals.perps, together } }, ...more };
  }
  stop(): void {
    this.server.close();
    this.server.closeAllConnections();
  }
}
