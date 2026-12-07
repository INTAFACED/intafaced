import { describe, expect, it } from 'vitest';
import { listSummary } from './crm-view';

describe('CRM views', () => {
  it('shows the "shown / overdue" line only while a search is active', () => {
    expect(listSummary({ searching: false, loading: false, shown: 7, overdue: 0 })).toBeNull();
    expect(listSummary({ searching: true, loading: false, shown: 3, overdue: 1 })).toBe('3 shown · 1 overdue');
    expect(listSummary({ searching: true, loading: true, shown: 3, overdue: 1 })).toBe('Searching…');
  });
});
