import { describe, expect, it } from 'vitest';
import { featureById } from '../../../app/feature-registry';

describe('news and calendar addresses', () => {
  it('are in the registry as blocked with the feed.news reason, never hidden', () => {
    const feature = featureById('trade-news-calendar');
    expect(feature?.status).toBe('blocked');
    expect(feature?.reason).toContain('feed.news');
    expect(feature?.paths).toEqual(['/trade/news', '/trade/calendar']);
  });
});
