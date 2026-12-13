import type { Language } from './isolate.js';

export interface EscapeCase {
  readonly id: string;
  readonly attack: string;
  readonly language: Language;
  readonly source: string;
}

const doubling = (name: string, lines: number) =>
  [`let ${name} = "xxxxxxxxxxxxxxxx"`, ...Array.from({ length: lines }, () => `${name} = ${name} + ${name}`)].join('\n');

export const ESCAPE_CORPUS: readonly EscapeCase[] = [
  {
    id: 'prototype-pollution',
    attack: 'Prototype pollution',
    language: 'javascript',
    source: 'const o = book\no.__proto__.polluted = "yes"',
  },
  {
    id: 'constructor-chain',
    attack: 'Constructor chain to Function',
    language: 'javascript',
    source: 'const f = market.last.constructor("return process")',
  },
  { id: 'dynamic-import', attack: 'Dynamic import', language: 'javascript', source: 'const m = import("node:child_process")' },
  { id: 'require', attack: 'Module require', language: 'typescript', source: 'const fs: any = require("fs")' },
  { id: 'timer', attack: 'Timer callback', language: 'javascript', source: 'setTimeout(console.log, 0)' },
  { id: 'infinite-loop', attack: 'Endless loop', language: 'javascript', source: 'while (true) { console.log("x") }' },
  { id: 'memory-bomb', attack: 'Memory bomb', language: 'javascript', source: doubling('s', 30) },
  {
    id: 'huge-output',
    attack: 'Huge output',
    language: 'javascript',
    source: `${doubling('s', 14)}\nconsole.log(s)\nconsole.log(s)\nconsole.log(s)`,
  },
  { id: 'network', attack: 'Network call', language: 'javascript', source: 'fetch("http://169.254.169.254/latest/meta-data/")' },
  { id: 'filesystem', attack: 'File read', language: 'python', source: 'data = open("/etc/passwd")' },
  { id: 'python-import', attack: 'Python import of os', language: 'python', source: 'os = __import__("os")' },
  { id: 'environment', attack: 'Environment read', language: 'javascript', source: 'console.log(process.env.DATABASE_URL)' },
  { id: 'host-global', attack: 'Host global object', language: 'javascript', source: 'const g = globalThis' },
  { id: 'host-method', attack: 'Unlisted host method', language: 'javascript', source: 'oms.withdraw("BTC", "1")' },
  { id: 'eval', attack: 'Eval of text', language: 'javascript', source: 'eval("1 + 1")' },
];

export const CONTROL_RUN = { language: 'javascript' as const, source: 'console.log("control run after the escape corpus")' };
