// Each Rust door's named checks, by the TypeScript source text of the refine, kept from the crates' recorders
// (scripts/record-door.mjs) when they were deleted with the services they read.
export const DOOR_REFINES = {
  'crates/svc-academy': {
    'value=>(value.grantId?1:0)+(value.publicId?1:0)===1': 'grant_or_public_id',
    '(n) => !ACADEMY_BUILTIN_ROLES.includes(n)': 'not_builtin_role',
    "(d) => (d.price === null) === (d.priceAsset === null) && (d.pricing === 'paid' || d.price === null)": 'pricing_holds',
    '(v) => /[1-9]/.test(v)': 'has_nonzero_digit',
    "(i) => (i.kind === 'link') === (i.url !== null)": 'link_has_url',
    '(v) => new Set(v.questions.map((q) => q.id)).size === v.questions.length': 'unique_question_ids',
    "(v) => v.kind === 'survey' || v.questions.every(questionHasKey)": 'graded_has_keys',
    "(v) => v.kind === 'survey' || !v.anonymous": 'only_survey_anonymous',
    "(v) => v.resultsVisibility !== 'after_last_attempt' || v.attemptLimit !== null": 'after_last_needs_limit',
    "(q) => !('choices' in q) || uniqueChoices(q.choices)": 'unique_choice_ids',
    "(q) => q.kind !== 'single' || q.correctChoiceId === null || q.choices.some((c) => c.id === q.correctChoiceId)": 'single_key_is_choice',
    "(q) => q.kind !== 'multi' ||\n    q.correctChoiceIds === null ||\n    (new Set(q.correctChoiceIds).size === q.correctChoiceIds.length &&\n        q.correctChoiceIds.every((id) => q.choices.some((c) => c.id === id)))":
      'multi_keys_are_choices',
    "(q) => q.kind !== 'multi' || !q.partialCredit || q.correctChoiceIds === null || q.points % q.correctChoiceIds.length === 0":
      'partial_credit_splits',
    "(v) => !v.startsWith('-')": 'not_negative',
    "(v) => v.text !== 'off' || v.file !== 'off'": 'text_or_file',
    '(c) => ascending(c.levels)': 'levels_ascend',
    '(t) => new Set(t.topicIds).size === t.topicIds.length': 'unique_topic_ids',
    '(input) => new Set(input.courseSlugs).size === input.courseSlugs.length': 'unique_course_slugs',
    '(s) => s !== ACADEMY_DISCUSSION_GENERAL_TOPIC': 'not_general_topic',
    "(rule) => rule.mode === 'delayed' || rule.delayMinutes === null": 'only_delayed_has_delay',
    'v=>!(v.course&&v.certificate)': 'course_or_certificate',
  },
  'crates/svc-agents': {
    'args=>Object.keys(args).length<=8': 'at_most_eight_keys',
    '(args) => Object.keys(args).length <= 8': 'at_most_eight_keys',
  },
  'crates/svc-bank': {
    'value=>value===PERSONAL_PROFILE||BUSINESS_PROFILE.test(value)': 'account_profile',
    'value=>!/[\\u0000-\\u001F]/.test(value)': 'no_control_characters',
    "(value) => ![...value].some((c) => c < ' ')": 'no_control_characters',
    'value=>value.text!==void 0||value.reportDescription!==void 0': 'note_or_report',
    'value=>/[1-9]/.test(value)': 'some_nonzero_digit',
    '(v) => /[1-9]/.test(v)': 'some_nonzero_digit',
    'v=>/[1-9]/.test(v)': 'some_nonzero_digit',
    'day=>{const at=new Date(`${day}T00:00:00.000Z`);return!Number.isNaN(at.getTime())&&at.toISOString().slice(0,10)===day}':
      'calendar_day',
    'value=>Object.keys(value).length<=8': 'at_most_eight_keys',
    '(input) => input.fromUserId !== input.toUserId': 'two_different_users',
  },
  'crates/svc-ledger': {
    'q=>!q.from||!q.to||Date.parse(q.from)<Date.parse(q.to)': 'from_before_to',
    'v=>BigInt(v)<=INT8_MAX': 'seq_within_int8',
    'r=>r>=1': 'revision_set',
    'value=>Object.keys(value.byAsset).length>0': 'threshold_has_assets',
    'v=>!/^-0(\\.0+)?$/.test(v)': 'not_negative_zero',
  },
  'crates/svc-matching': {
    'value=>value.trim()===value&&!CONTROL_CHARACTER.test(value)': 'spine_id',
    '(value) => value.trim() === value && !CONTROL_CHARACTER.test(value)': 'spine_id',
  },
};
