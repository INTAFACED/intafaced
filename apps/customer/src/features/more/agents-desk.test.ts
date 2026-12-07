import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The agents' screens on the desk's kit (issue 13329): their sheets take only the kit's roles, and their controls are
// the kit's. The look-drift rule for old names is its own issue (13342); this holds these sheets until it lands.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const SHEETS = ['./more.css', './depth.css'];
const OLD = /--(?:color|font|spacing)-[\w-]+|--text-(?:14|15|18)\b|--if-(?!space-|dur-|ease)[\w-]+/;

describe('the agents screens draw on the desk kit only', () => {
  it.each(SHEETS)('%s holds no old token name, raw colour, pixel size or font', (sheet) => {
    const css = read(sheet).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(OLD);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
    expect(css.replace(/\b1px\b/g, '')).not.toMatch(/\d+px\b/);
    for (const family of css.matchAll(/font-family:\s*([^;]+);/g)) expect(family[1]).toMatch(/^var\(--lit-font-[\w-]+\)$/);
  });

  it.each(['./AgentConnect.tsx', './AgentAccess.tsx', './AgentAutomation.tsx', './AgentMemory.tsx', './Agents.tsx'])(
    '%s draws no raw browser control',
    (file) => {
      const code = read(file).replace(/\{\/\*[\s\S]*?\*\/\}|\/\/.*$/gm, '');
      expect(code).not.toMatch(/<(?:button|input|select|textarea)\b/);
    },
  );
});
