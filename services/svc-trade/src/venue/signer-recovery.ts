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

/** Every signed order, close and approval waits for this answer, and the gateway hangs up after 15 seconds. */
const ANSWER_WITHIN_MS = 2_000;

interface ThreadOptions {
  readonly answerWithinMs: number;
  readonly start: () => Worker;
  readonly late: (afterMs: number) => void;
  readonly warm?: boolean;
}

interface Asked {
  readonly hash: Hex;
  readonly signature: Hex;
  readonly resolve: (address: string) => void;
  readonly reject: (error: unknown) => void;
}

interface Pending extends Asked {
  readonly timer: ReturnType<typeof setTimeout>;
}

const recoverFor = ({ hash, signature, resolve, reject }: Asked): void => {
  recoverInThread(hash, signature).then(resolve, reject);
};

class RecoveryThread {
  private worker: Worker | null = null;
  private readonly pending = new Map<number, Pending>();
  /** It let somebody wait too long, so it gets no more work until it answers. */
  isLate = false;

  constructor(private readonly opts: ThreadOptions) {}

  get load(): number {
    return this.pending.size;
  }

  warm(): void {
    try {
      this.started();
    } catch {
      // Recovery falls back to in-thread execution if a worker fails to start.
    }
  }

  send(id: number, asked: Asked): void {
    const worker = this.started();
    const timer = setTimeout(() => this.ranOut(id), this.opts.answerWithinMs);
    this.pending.set(id, { ...asked, timer });
    worker.postMessage({ id, hash: asked.hash, signature: asked.signature });
  }

  private ranOut(id: number): void {
    const pending = this.taken(id);
    if (!pending) return;
    if (!this.isLate) this.opts.late(this.opts.answerWithinMs);
    this.isLate = true;
    recoverFor(pending);
  }

  private taken(id: number): Pending | undefined {
    const pending = this.pending.get(id);
    if (!pending) return undefined;
    clearTimeout(pending.timer);
    this.pending.delete(id);
    return pending;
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
    this.isLate = false;
    for (const id of this.pending.keys()) {
      const stranded = this.taken(id);
      if (stranded) recoverFor(stranded);
    }
  }

  private started(): Worker {
    if (this.worker) return this.worker;
    const worker = this.opts.start();
    worker.unref();
    worker.on('message', (message: unknown) => {
      const parsed = answer.safeParse(message);
      if (!parsed.success) return;
      this.isLate = false;
      const pending = this.taken(parsed.data.id);
      if (!pending) return;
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

export function signerRecoveryThreads(count: number, opts: Partial<ThreadOptions> = {}): SignerRecoveryThreads {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error(`signer recovery needs at least one thread, not ${count}`);
  const {
    answerWithinMs = ANSWER_WITHIN_MS,
    start = () => new Worker(fileURLToPath(import.meta.url), { workerData: { role: WORKER_ROLE } }),
    late = () => undefined,
    warm = false,
  } = opts;
  const threads = Array.from({ length: count }, () => new RecoveryThread({ answerWithinMs, start, late }));
  if (warm) for (const thread of threads) thread.warm();
  let next = 0;
  return {
    recover: (hash, signature) =>
      new Promise<string>((resolve, reject) => {
        const asked = { hash, signature, resolve, reject };
        const answering = threads.filter((t) => !t.isLate);
        if (answering.length === 0) return recoverFor(asked);
        const thread = answering.reduce((least, t) => (t.load < least.load ? t : least));
        try {
          thread.send(++next, asked);
        } catch {
          recoverFor(asked);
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
