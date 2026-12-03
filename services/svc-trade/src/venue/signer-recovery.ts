import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { recoverAddress, type Hex } from 'viem';
import { z } from 'zod';

export type RecoverSigner = (hash: Hex, signature: Hex) => Promise<string>;

export const recoverInThread: RecoverSigner = async (hash, signature) => (await recoverAddress({ hash, signature })).toLowerCase();

const WORKER_ROLE = 'trade.signer-recovery';

const job = z.object({ id: z.number(), hash: z.string(), signature: z.string() });
const answer = z.union([z.object({ id: z.number(), address: z.string() }), z.object({ id: z.number(), refused: z.string() })]);
const isHex = (value: string): value is Hex => value.startsWith('0x');

class RecoveryRefused extends Error {}

interface Pending {
  readonly hash: Hex;
  readonly signature: Hex;
  readonly resolve: (address: string) => void;
  readonly reject: (error: unknown) => void;
}

class RecoveryThread {
  private worker: Worker | null = null;
  private readonly pending = new Map<number, Pending>();

  get load(): number {
    return this.pending.size;
  }

  send(id: number, pending: Pending): void {
    this.pending.set(id, pending);
    this.started().postMessage({ id, hash: pending.hash, signature: pending.signature });
  }

  async close(): Promise<void> {
    const worker = this.worker;
    if (!worker) return;
    this.recoverHere(worker);
    await worker.terminate();
  }

  private recoverHere(worker: Worker): void {
    if (this.worker !== worker) return;
    this.worker = null;
    const stranded = [...this.pending.values()];
    this.pending.clear();
    for (const p of stranded) recoverInThread(p.hash, p.signature).then(p.resolve, p.reject);
  }

  private started(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { role: WORKER_ROLE } });
    worker.unref();
    worker.on('message', (message: unknown) => {
      const parsed = answer.safeParse(message);
      if (!parsed.success) return;
      const pending = this.pending.get(parsed.data.id);
      if (!pending) return;
      this.pending.delete(parsed.data.id);
      if ('address' in parsed.data) pending.resolve(parsed.data.address);
      else pending.reject(new RecoveryRefused(parsed.data.refused));
    });
    worker.on('error', () => this.recoverHere(worker));
    worker.on('exit', () => this.recoverHere(worker));
    this.worker = worker;
    return worker;
  }
}

export interface SignerRecoveryThreads {
  readonly recover: RecoverSigner;
  close(): Promise<void>;
}

export function signerRecoveryThreads(count: number): SignerRecoveryThreads {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error(`signer recovery needs at least one thread, not ${count}`);
  const threads = Array.from({ length: count }, () => new RecoveryThread());
  let next = 0;
  return {
    recover: (hash, signature) =>
      new Promise<string>((resolve, reject) => {
        const thread = threads.reduce((least, t) => (t.load < least.load ? t : least));
        try {
          thread.send(++next, { hash, signature, resolve, reject });
        } catch {
          recoverInThread(hash, signature).then(resolve, reject);
        }
      }),
    close: async () => {
      await Promise.all(threads.map((t) => t.close()));
    },
  };
}

function serveRecovery(): void {
  const port = parentPort;
  if (!port) return;
  port.on('message', (message: unknown) => {
    const parsed = job.safeParse(message);
    if (!parsed.success) return;
    const { id, hash, signature } = parsed.data;
    if (!isHex(hash) || !isHex(signature)) {
      port.postMessage({ id, refused: 'not hex' });
      return;
    }
    recoverInThread(hash, signature).then(
      (address) => port.postMessage({ id, address }),
      (error: unknown) => port.postMessage({ id, refused: error instanceof Error ? error.message : String(error) }),
    );
  });
}

if (!isMainThread && z.object({ role: z.literal(WORKER_ROLE) }).safeParse(workerData).success) serveRecovery();
