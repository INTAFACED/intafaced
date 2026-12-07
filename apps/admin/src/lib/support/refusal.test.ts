import { describe, expect, it } from 'vitest';
import type { FounderCallFailure } from '@/lib/desk';
import { explainSupportFailure, supportCodeOf } from './refusal';

const refusal = (message: string, status: number, code: string | null = null) => ({ code, message, status });
const refused = (message: string, status = 412, code: string | null = null): FounderCallFailure<unknown> => ({
  kind: 'refused',
  refusal: refusal(message, status, code),
  requestId: null,
});

describe('a forbidden answer', () => {
  it('is not blamed on permission when the session simply ended', () => {
    const view = explainSupportFailure({ kind: 'forbidden', refusal: refusal('x', 401), requestId: null });
    expect(view.title).toBe('You are signed out');
  });
});

describe('svc-support’s typed refusals', () => {
  it('finds the code inside a longer message', () => {
    expect(supportCodeOf('Refused: support.transition_illegal (open -> open)', null)).toBe('support.transition_illegal');
    expect(supportCodeOf('no code here', null)).toBeNull();
  });
  it('a not-found by class gets the not-found answer even when the service hides the code', () => {
    expect(explainSupportFailure(refused('Not found', 404)).title).toBe('No such ticket');
  });
  it('an unknown refusal falls back to the general answers, never a raw code in the title', () => {
    const view = explainSupportFailure(refused('support.something_new', 400));
    expect(view.title).toBe('The service refused this');
    expect(view.changed).toBe('no');
  });
});

describe('the answers that are not refusals', () => {
  it('a write that may have reached the service is "not known"', () => {
    expect(explainSupportFailure({ kind: 'unavailable', uncertain: true, requestId: null }).changed).toBe('unknown');
  });
  it('a service that has not switched this on says so', () => {
    expect(explainSupportFailure({ kind: 'not_built', procedure: 'escalate', requestId: null })).toMatchObject({
      code: 'not_built',
      changed: 'no',
    });
  });
  it('an unreadable success is "not known", never done', () => {
    expect(explainSupportFailure({ kind: 'invalid', requestId: null }).changed).toBe('unknown');
  });
});

describe('the owner refusals', () => {
  it.each([
    ['support.release.not_assignee', 'Only the person holding the request can unclaim it'],
    ['support.not_lead', 'Only a lead can do that'],
  ])('a forbidden %s is that refusal, with its code, not a missing permission', (code, title) => {
    const view = explainSupportFailure({ kind: 'forbidden', refusal: refusal(code, 403), requestId: null });
    expect([view.title, view.code, view.changed]).toEqual([title, code, 'no']);
  });
});
