// The process a trader's code runs in. It is started with an empty environment and Node's permission model: no other process, no worker, no
// native code, no writing, and reading only its own few files (src/signal/code.ts). Inside it the code runs in QuickJS compiled to
// WebAssembly, which was built without network, files, clock or timers. So the code has nothing to call, and if it ever broke out of the
// interpreter it would stand in a process that can do nothing either.
//
// Lines in:  JSON {source, inputs, limits} or "t o h l c v position" for one closed candle.
// Lines out: "ready", "ok <letters>", or "no <code> <JSON text>".
import dgram from 'node:dgram';
import dns from 'node:dns';
import { readSync } from 'node:fs';
import net from 'node:net';
import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core';
import release from '@jitl/quickjs-wasmfile-release-sync';

// Node 22's permission model covers neither the network nor signals to other processes, so those doors are taken out by hand before any
// foreign code is read. That is a second wall only: code that broke out of the interpreter could look for a door missed here.
const shut = () => {
  throw new Error('no network here');
};
net.Socket.prototype.connect = shut;
net.Server.prototype.listen = shut;
dgram.createSocket = shut;
for (const name of ['bind', 'connect', 'send']) dgram.Socket.prototype[name] = shut;
for (const names of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
  for (const name of Object.getOwnPropertyNames(names)) if (/^(lookup|resolve|reverse)/.test(name)) names[name] = shut;
}
process.kill = shut;
for (const name of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']) delete globalThis[name];

const quickjs = await newQuickJSWASMModuleFromVariant(newVariant(release, {}));
const say = (line) => process.stdout.write(`${line}\n`);

/** Taken away: the clock and chance would make the same strategy do different things. `console` says nothing. */
const PRELUDE = `
  delete globalThis.Date;
  delete globalThis.performance;
  Math.random = () => { throw new Error('Math.random is not available: the same strategy must always do the same'); };
  globalThis.console = Object.freeze({ log() {}, warn() {}, error() {}, info() {} });
`;

/** Runs after the trader's code in the same script scope, so it finds `onBar` however it was declared. */
const step = (inputs) => `
  (() => {
    if (typeof onBar !== 'function') throw new Error('the code has no function onBar(bar, ctx)');
    const history = [];
    const inputs = Object.freeze(${JSON.stringify(inputs)});
    return (time, open, high, low, close, volume, position) => {
      const bar = Object.freeze({ time, open, high, low, close, volume });
      history.push(bar);
      const answer = onBar(bar, { position, inputs, history });
      if (answer === undefined || answer === null) return '';
      if (answer === 'long' || answer === 'short' || answer === 'flat') return answer;
      throw new Error('onBar must return "long", "short", "flat" or nothing');
    };
  })()
`;

let runtime = null;
let vm = null;
let onCandle = null;
let limits = null;
let lines = 0;
/** Time spent on the code in this process, over every start. */
let spent = 0;
/** What this process has really worked. On a busy computer much of the time that passes is only waiting, and that is not the code's fault. */
const cpuMs = () => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};

function end() {
  onCandle?.dispose();
  vm?.dispose();
  runtime?.dispose();
  runtime = vm = onCandle = null;
}

class Failed extends Error {
  constructor(code, text) {
    super(text);
    this.code = code;
  }
}

/**
 * What was thrown, in a few short texts. The code can throw anything, so only plain texts and numbers are taken over: writing out a whole
 * object could take longer than the code itself was allowed to work.
 */
function readError(thrown) {
  const plain = (handle) => {
    const type = vm.typeof(handle);
    return type === 'string' ? vm.getString(handle).slice(0, 2_000) : type === 'number' ? vm.getNumber(handle) : undefined;
  };
  const of = (name) => {
    try {
      const handle = vm.getProp(thrown, name);
      const value = plain(handle);
      handle.dispose();
      return value;
    } catch {
      return undefined;
    }
  };
  const isObject = ['object', 'function'].includes(vm.typeof(thrown));
  const message = String((isObject ? of('message') : plain(thrown)) ?? 'it threw something that is not an error').slice(0, 300);
  return {
    message,
    name: isObject ? of('name') : undefined,
    stack: String((isObject && of('stack')) || ''),
    lineNumber: isObject ? of('lineNumber') : undefined,
  };
}

/** Takes the value out of a QuickJS answer, or says in one line what went wrong and where. */
function valueOf(result, took) {
  if (!result.error) return result.value;
  const error = readError(result.error);
  result.error.dispose();
  const { message } = error;
  if (message === 'interrupted')
    throw new Failed('lab.code_too_slow', `it worked for ${Math.round(took)} ms on one candle; the limit is ${limits.candleMs}`);
  if (/out of memory/.test(message))
    throw new Failed('lab.code_too_big', `it needs more than ${Math.floor(limits.memoryBytes / 1_048_576)} MB`);
  // All of this comes from the trader's code, which can throw whatever it likes.
  const found = Number(/strategy\.js:(\d+)/.exec(error.stack)?.[1] ?? error.lineNumber);
  const where = found >= 1 && found <= lines ? `line ${found}: ` : '';
  if (limits.tell === 'all') throw new Failed('lab.code_failed', `${where}${message.replaceAll(/\p{Cc}+/gu, ' ')}`);
  const kind = ['ReferenceError', 'TypeError', 'RangeError', 'SyntaxError'].find((name) => name === error.name) ?? 'an error';
  throw new Failed('lab.code_failed', `${where}${kind}. On real prices the lab does not pass on what the code itself says`);
}

/** Runs one piece of the code against the clock, for this candle and for the whole process. */
function timed(work) {
  // Neither clock alone is right: time that passes counts waiting, and the processor time also counts what Node does beside the code.
  const all = Math.min(spent, cpuMs());
  if (limits.totalMs !== null && all >= limits.totalMs)
    throw new Failed('lab.code_too_slow', `it worked for ${Math.floor(all / 1000)} seconds in all; the limit is ${limits.totalMs / 1000}`);
  const [began, busy] = [Date.now(), cpuMs()];
  const took = () => Math.min(Date.now() - began, cpuMs() - busy);
  runtime.setInterruptHandler(() => Date.now() - began > limits.candleMs && took() > limits.candleMs);
  const result = work();
  spent += Date.now() - began;
  return valueOf(result, took());
}

function run(code, name) {
  return timed(() => vm.evalCode(code, name, { type: 'global' }));
}

function start(message) {
  end();
  limits = message.limits;
  lines = message.source.split('\n').length;
  runtime = quickjs.newRuntime();
  runtime.setMemoryLimit(limits.memoryBytes);
  runtime.setMaxStackSize(256 * 1024);
  vm = runtime.newContext();
  run(PRELUDE, 'lab.js').dispose();
  run(message.source, 'strategy.js').dispose();
  onCandle = run(step(message.inputs), 'lab.js');
  say('ready');
}

function candle(line) {
  const [t, o, h, l, c, v, position] = line.split(' ');
  const args = [t, o, h, l, c, v].map((x) => vm.newNumber(Number(x)));
  args.push(vm.newString(position));
  const value = timed(() => {
    const result = vm.callFunction(onCandle, vm.undefined, ...args);
    for (const arg of args) arg.dispose();
    return result;
  });
  say(`ok ${vm.getString(value)}`);
  value.dispose();
}

function take(line) {
  try {
    if (line.startsWith('{')) start(JSON.parse(line));
    else candle(line);
  } catch (error) {
    // After a failure the interpreter is not trusted again; the parent ends this process.
    say(`no ${error instanceof Failed ? error.code : 'lab.code_failed'} ${JSON.stringify(String(error.message).slice(0, 400))}`);
  }
}

// Plain blocking reads: there is nothing else to do here while waiting, and it is six times faster than streams.
say('up');
const buffer = Buffer.alloc(65_536);
let rest = Buffer.alloc(0);
for (;;) {
  let read;
  try {
    read = readSync(0, buffer);
  } catch (error) {
    if (error.code === 'EAGAIN') continue;
    break;
  }
  if (read === 0) break;
  rest = Buffer.concat([rest, buffer.subarray(0, read)]);
  for (let end = rest.indexOf(10); end >= 0; end = rest.indexOf(10)) {
    take(rest.subarray(0, end).toString('utf8'));
    rest = rest.subarray(end + 1);
  }
}
