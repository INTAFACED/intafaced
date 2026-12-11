import { describe, expect, it } from 'vitest';
import { EMPTY_CHART_TEMPLATES, chartTemplatesValueSchema } from '@intafaced/contracts/chart-templates-preferences';
import { saveTemplate } from './templates';
import { EMPTY_STORE, addStudy, type StudyStore } from './studies/model';
import { STUDIES } from './studies/catalogue';

const NOW = new Date('2026-11-07T09:00:00.000Z');



describe('a template holding any indicator (#12906)', () => {
  it('the account accepts a template of every indicator the chart lists, with its default inputs', () => {
    const every = STUDIES.reduce((store, { kind }) => addStudy(store, kind), EMPTY_STORE);
    for (let at = 0; at < every.studies.length; at += 20) {
      const part: StudyStore = { ...every, studies: every.studies.slice(at, at + 20) };
      const saved = saveTemplate(
        EMPTY_CHART_TEMPLATES,
        { name: `TEST all ${at}`, studies: part, style: 'candles', scheme: 'standard' },
        NOW,
      );
      const parsed = chartTemplatesValueSchema.safeParse(JSON.parse(JSON.stringify(saved)));
      expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues[0])).toBe(true);
    }
  });
});
