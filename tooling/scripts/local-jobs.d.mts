export declare function localJobs(env?: Record<string, string | undefined>): number | null;
export declare const LOCAL_WORKER_HEAP_MB: number;
export declare function localWorkerHeap(env?: Record<string, string | undefined>): string[];
export declare function localWorkers(env?: Record<string, string | undefined>): { maxWorkers?: number };
