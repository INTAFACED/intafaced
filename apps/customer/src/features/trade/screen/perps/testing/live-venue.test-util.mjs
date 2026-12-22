export const routeLiveVenue = (page, marks) =>
  page.addInitScript((opening) => {
    const sockets = new Set();
    const venue = (window.__venue = { marks: { ...opening }, down: false, asked: [] });
    class LiveSocket extends EventTarget {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      readyState = 0;
      bufferedAmount = 0;
      constructor(url) {
        super();
        this.url = String(url);
        setTimeout(() => {
          if (venue.down) return this.close();
          this.readyState = 1;
          sockets.add(this);
          this.tell('open', new Event('open'));
        }, 1);
      }
      tell(type, event) {
        this.dispatchEvent(event);
        this[`on${type}`]?.(event);
      }
      push(body) {
        this.tell('message', new MessageEvent('message', { data: JSON.stringify(body) }));
      }
      send(text) {
        const { op, id, channels = [] } = JSON.parse(text);
        if (op !== 'subscribe') return;
        venue.asked.push(...channels);
        const results = channels.map((one, i) => (one.ch === 'marks' ? { i, ok: true } : { i, ok: true, market: one.market }));
        setTimeout(() => {
          this.push({ op: 'ack', id, results });
          if (channels.some((one) => one.ch === 'marks'))
            this.push({ ch: 'marks', data: { type: 'snapshot', at: Date.now(), marks: venue.marks } });
        }, 1);
      }
      close() {
        if (this.readyState === 3) return;
        this.readyState = 3;
        sockets.delete(this);
        this.tell('close', new CloseEvent('close', { code: 1011 }));
      }
    }
    venue.say = (moved) => {
      Object.assign(venue.marks, moved);
      for (const one of sockets) one.push({ ch: 'marks', data: { type: 'update', at: Date.now(), marks: moved } });
    };
    venue.fall = () => {
      venue.down = true;
      for (const one of [...sockets]) one.close();
    };
    venue.rise = (moved) => {
      Object.assign(venue.marks, moved);
      venue.down = false;
    };
    window.WebSocket = new Proxy(window.WebSocket, {
      construct: (Real, [url, ...rest]) => (String(url).includes('/ws/stream') ? new LiveSocket(url) : new Real(url, ...rest)),
    });
  }, marks);

export const venueSays = (page, moved) => page.evaluate((marks) => window.__venue.say(marks), moved);
