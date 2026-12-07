import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The agents' screens on the desk's kit (issue 13329): their sheets take only the kit's roles, and their controls are
// the kit's. The look-drift rule for old names is its own issue (13342); this holds these sheets until it lands.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

describe('the agents screens draw on the desk kit only', () => {
  it.each(['./AgentConnect.tsx', './AgentAccess.tsx', './AgentAutomation.tsx', './AgentMemory.tsx', './Agents.tsx'])(
    '%s draws no raw browser control',
    (file) => {
      const code = read(file).replace(/\{\/\*[\s\S]*?\*\/\}|\/\/.*$/gm, '');
      expect(code).not.toMatch(/<(?:button|input|select|textarea)\b/);
    },
  );
});
