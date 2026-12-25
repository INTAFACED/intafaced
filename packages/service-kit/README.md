# @intafaced/service-kit

What a new backend slice would otherwise write by hand, written once: typed refusals, owner values, the owner check, and
the test set-up. It never posts to the
ledger and never imports `@intafaced/ledger-client`: money still moves only through its recipes.

Step-up is left out on purpose. Each money door binds its own fields and consumes svc-identity's approval through its
own store. A shared wrapper would be a second way to do the same
thing, not less code.

## Use

```ts
import { blankAsUnset, defineRefusals, requireOwned, requireSetting } from '@intafaced/service-kit';

export const reports = defineRefusals('GradeReportError', {
  'academy.course_not_found': 'NOT_FOUND',
  'academy.grade_report_cap_unset': 'PRECONDITION_FAILED',
});

// env.ts: blank stays unset, never zero
ACADEMY_GRADE_REPORT_CAP: blankAsUnset(z.coerce.number().int().min(0)),

// service: a blank owner value refuses before anything is written; someone else's row reads as missing
const cap = requireSetting(env.ACADEMY_GRADE_REPORT_CAP, reports, 'academy.grade_report_cap_unset');
const row = requireOwned(found, (r) => r.owner_id, caller, reports, 'academy.course_not_found');

// router: the refusal keeps its code on the wire (error.data.cause.code)
.mutation(({ ctx, input }) => reports.guard(() => service.save(input, ctx.principal!)))
```

Tests:

```ts
import { edgeCallers, expectRefusal, useServiceDb } from '@intafaced/service-kit/testing';

const db = useServiceDb({ service: 'academy', from: import.meta.url }); // migrations, truncate, drop
const callers = edgeCallers({ serviceName: 'svc-support', scopes: ['support:read'] });
router.createCaller(callers.signed()); // or callers.anonymous(), callers.forged()
await expectRefusal(call, 'academy.grade_report_cap_unset', 'PRECONDITION_FAILED');
```
