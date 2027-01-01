import { newsOf, openLine, streamMessage, type AccountNews, type AddressSocket, type Stream } from './door.js';

export interface Listening {
  hear(news: AccountNews): void;
  gone(): void;
}

/** Everybody who is being read shares one connection. It is there only while somebody is. */
export class Line {
  private socket: AddressSocket | null = null;
  private open: Promise<void> = Promise.resolve();
  private readonly listening = new Map<string, Listening>();

  constructor(private readonly connect: (url: string) => AddressSocket) {}

  async join(address: string, who: Listening): Promise<void> {
    this.listening.set(address, who);
    if (this.socket === null) {
      const socket = openLine(this.connect);
      this.socket = socket;
      this.open = new Promise((ready) => {
        socket.onopen = () => ready();
        socket.onclose = () => {
          ready();
          this.end(socket);
        };
      });
      socket.onmessage = ({ data }) => {
        const news = newsOf(data);
        if (news) this.listening.get(news.address)?.hear(news);
      };
    }
    await this.open;
  }

  say(method: 'subscribe' | 'unsubscribe', stream: Stream): void {
    this.socket?.send(streamMessage(method, stream));
  }

  leave(address: string): void {
    this.listening.delete(address);
    if (this.listening.size === 0 && this.socket) this.end(this.socket);
  }

  private end(socket: AddressSocket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    const left = [...this.listening.values()];
    this.listening.clear();
    for (const who of left) who.gone();
    socket.close();
  }

  close(): void {
    if (this.socket) this.end(this.socket);
  }
}
