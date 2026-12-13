import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

function httpGetJson(url, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`HTTP ${res.statusCode} from ${url}`));
          return;
        }
        try {
          resolve(JSON.parse(data));
        } catch (err) {
          reject(new Error(`Invalid JSON from ${url}: ${err.message}`));
        }
      });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Timeout after ${timeoutMs}ms requesting ${url}`));
    });
    req.on('error', reject);
  });
}

export function resolveChromiumBinary(checkoutRoot) {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const req = createRequire(path.join(checkoutRoot, 'package.json'));
  const { chromium } = req('@playwright/test');
  return chromium.executablePath();
}

async function listTargets(cdpUrl) {
  const base = cdpUrl.replace(/\/$/, '');
  const list = await httpGetJson(`${base}/json/list`);
  return Array.isArray(list) ? list : [];
}

export async function getVersion(cdpUrl) {
  const base = cdpUrl.replace(/\/$/, '');
  return httpGetJson(`${base}/json/version`);
}

export async function pickPageTarget(cdpUrl, preferredId = null) {
  const targets = await listTargets(cdpUrl);
  const pages = targets.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (preferredId) {
    const match = pages.find((p) => p.id === preferredId);
    if (match) return match;
  }
  const appPage = pages.find((p) => !String(p.url || '').startsWith('devtools://'));
  if (appPage) return appPage;
  if (pages.length) return pages[0];
  throw new Error(`No inspectable page target at ${cdpUrl}`);
}

export class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect(timeoutMs = 8000) {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        reject(new Error(`Timed out connecting to CDP WebSocket ${this.wsUrl}`));
      }, timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', (event) => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket error on ${this.wsUrl}: ${event.message ?? 'connection failed'}`));
      });
      ws.addEventListener('message', (event) => {
        let msg;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) {
            entry.reject(new Error(`CDP ${entry.method} failed: ${msg.error.message} (${msg.error.code})`));
          } else {
            entry.resolve(msg.result ?? {});
          }
          return;
        }
        if (msg.method) {
          const set = this.listeners.get(msg.method);
          if (set) {
            for (const fn of Array.from(set)) {
              try {
                fn(msg.params ?? {});
              } catch {}
            }
          }
        }
      });
      ws.addEventListener('close', () => {
        for (const [, entry] of this.pending) {
          clearTimeout(entry.timer);
          entry.reject(new Error('CDP WebSocket closed before response'));
        }
        this.pending.clear();
      });
    });
    return this;
  }

  send(method, params = {}, timeoutMs = 15000) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP WebSocket not open for ${method}`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(eventName, fn) {
    if (!this.listeners.has(eventName)) this.listeners.set(eventName, new Set());
    this.listeners.get(eventName).add(fn);
    return () => {
      this.listeners.get(eventName)?.delete(fn);
    };
  }

  waitForEvent(eventName, predicate = () => true, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`Timed out waiting for CDP event ${eventName} after ${timeoutMs}ms`));
      }, timeoutMs);
      const off = this.on(eventName, (params) => {
        if (predicate(params)) {
          clearTimeout(timer);
          off();
          resolve(params);
        }
      });
    });
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }
}

export function parseChord(chord) {
  const parts = String(chord)
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  let modifiers = 0;
  let key = '';
  for (const part of parts) {
    const low = part.toLowerCase();
    if (low === 'alt' || low === 'option') modifiers |= 1;
    else if (low === 'control' || low === 'ctrl') modifiers |= 2;
    else if (low === 'meta' || low === 'cmd' || low === 'command') modifiers |= 4;
    else if (low === 'shift') modifiers |= 8;
    else key = part;
  }
  const keyMap = {
    Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
    Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
    Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
    Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
    Delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
    Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
    ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
    ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
    ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
    ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  };
  if (keyMap[key]) return { ...keyMap[key], modifiers };
  if (/^Key([A-Z])$/.test(key)) {
    const letter = key.slice(3);
    const ch = modifiers & 8 ? letter : letter.toLowerCase();
    return { key: ch, code: key, windowsVirtualKeyCode: letter.charCodeAt(0), text: modifiers & 6 ? undefined : ch, modifiers };
  }
  if (/^Digit([0-9])$/.test(key)) {
    const d = key.slice(5);
    return { key: d, code: key, windowsVirtualKeyCode: d.charCodeAt(0), text: modifiers & 6 ? undefined : d, modifiers };
  }
  if (key.length === 1) {
    const upper = key.toUpperCase();
    return {
      key,
      code: /^[A-Z]$/.test(upper) ? `Key${upper}` : key,
      windowsVirtualKeyCode: upper.charCodeAt(0),
      text: modifiers & 6 ? undefined : key,
      modifiers,
    };
  }
  return { key, code: key, modifiers };
}
