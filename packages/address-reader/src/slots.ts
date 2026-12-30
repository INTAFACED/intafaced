import { LISTENED_MOST } from './door.js';
import { AddressReaderError } from './types.js';

/** Who may listen to an account now. The exchange refuses one too many, and then nobody hears why. */
export class Slots {
  private readonly taken = new Map<string, number>();
  private readonly waiting: { readonly address: string; readonly go: () => void }[] = [];

  isFree(address: string): boolean {
    return this.taken.has(address) || (this.taken.size < LISTENED_MOST && this.waiting.length === 0);
  }

  /** Gives back what it returns, once. */
  async take(address: string, waitMs: number): Promise<() => void> {
    if (this.isFree(address)) this.add(address);
    else
      await new Promise<void>((done, refuse) => {
        const one = {
          address,
          go: () => {
            clearTimeout(late);
            done();
          },
        };
        const late = setTimeout(() => {
          this.waiting.splice(this.waiting.indexOf(one), 1);
          refuse(new AddressReaderError('down', 'too many accounts are being read'));
        }, waitMs);
        this.waiting.push(one);
      });
    let isGiven = false;
    return () => {
      if (isGiven) return;
      isGiven = true;
      const left = (this.taken.get(address) ?? 1) - 1;
      if (left > 0) this.taken.set(address, left);
      else this.taken.delete(address);
      while (this.waiting[0] && (this.taken.has(this.waiting[0].address) || this.taken.size < LISTENED_MOST)) {
        const next = this.waiting.shift();
        if (!next) break;
        this.add(next.address);
        next.go();
      }
    };
  }

  private add(address: string): void {
    this.taken.set(address, (this.taken.get(address) ?? 0) + 1);
  }
}
