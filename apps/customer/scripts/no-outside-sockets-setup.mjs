/** External: Node 24 has its own WebSocket, so a unit test that forgets its stand-in would reach the exchange's test network. This one never opens. */
globalThis.WebSocket = class NeverOpens extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = 0;
  onopen = null;
  onmessage = null;
  onclose = null;
  onerror = null;
  constructor(url) {
    super();
    this.url = String(url);
  }
  send() {
    throw new Error(`nothing is sent to ${this.url} from a unit test`);
  }
  close() {
    this.readyState = 3;
  }
};
