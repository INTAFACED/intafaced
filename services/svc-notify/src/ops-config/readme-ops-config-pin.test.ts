import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { OPS_CONFIG_ACTION } from './four-eyes.js';

const here = dirname(fileURLToPath(import.meta.url));
const readme = readFileSync(join(here, '../../README.md'), 'utf8');

function section(heading: string): string {
  const start = readme.indexOf(heading);
  expect(start, `README has no "${heading}" section`).toBeGreaterThanOrEqual(0);
  const next = readme.indexOf('\n### ', start + heading.length);
  return readme.slice(start, next === -1 ? undefined : next);
}

const opsConfig = section('### Channel settings and identity message templates');

describe('README ops-config two-person change (#11561)', () => {
  it('names every ops-config proposal', () => {
    for (const name of ['channelSettingProposal', 'templateProposal', 'contactPolicyProposal'])
      expect(opsConfig, `README omits ${name}`).toContain(`\`${name}\``);
  });

  it('names the actionType the proposals return and the approval has to carry', () => {
    expect(opsConfig).toContain('`actionType`');
    expect(opsConfig).toContain(`\`${OPS_CONFIG_ACTION}\``);
  });

  it('says an approval made for a different action is refused notify.approval_spent', () => {
    expect(opsConfig).toMatch(/`notify\.approval_spent`, and so does an approval made for a different action/);
  });
});
