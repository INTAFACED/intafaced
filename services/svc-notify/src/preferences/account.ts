export interface CommandLog {
  find(userId: string, procedure: string, clientRequestId: string): Promise<unknown | null>;
  put(userId: string, procedure: string, clientRequestId: string, result: unknown): Promise<void>;
}

export class MemoryCommandLog implements CommandLog {
  private readonly rows = new Map<string, unknown>();

  async find(userId: string, procedure: string, clientRequestId: string): Promise<unknown | null> {
    return this.rows.get(`${userId}\0${procedure}\0${clientRequestId}`) ?? null;
  }

  async put(userId: string, procedure: string, clientRequestId: string, result: unknown): Promise<void> {
    const key = `${userId}\0${procedure}\0${clientRequestId}`;
    if (!this.rows.has(key)) this.rows.set(key, result);
  }
}
