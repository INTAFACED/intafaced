export { localTestDatabaseUrl } from './seed-spot-test-listing.mjs';

export const TEST_KYB_ENTITY_TYPES = Object.freeze([
  Object.freeze({
    entityType: 'private_company',
    documentKeys: ['test_certificate_of_incorporation', 'test_proof_of_address'],
    peopleRoles: ['test_director', 'test_beneficial_owner'],
    questionnaireKeys: ['test_source_of_funds'],
    countries: ['DE', 'GB'],
  }),
  Object.freeze({
    entityType: 'sole_proprietorship',
    documentKeys: ['test_proof_of_identity', 'test_proof_of_address'],
    peopleRoles: ['test_proprietor'],
    questionnaireKeys: ['test_nature_of_business'],
    countries: ['DE', 'GB'],
  }),
]);

export const TEST_KYB_UPLOAD_RULES = Object.freeze({
  maxBytes: 700 * 1024,
  contentTypes: Object.freeze(['application/pdf', 'image/png']),
});

export async function insertKybTestRequirements(sql) {
  const types = [];
  for (const t of TEST_KYB_ENTITY_TYPES) {
    const rows = await sql`
      INSERT INTO pay.kyb_entity_types (entity_type, document_keys, people_roles, questionnaire_keys, countries)
      VALUES (${t.entityType}, ${t.documentKeys}, ${t.peopleRoles}, ${t.questionnaireKeys}, ${t.countries})
      ON CONFLICT (entity_type) DO NOTHING
      RETURNING entity_type
    `;
    types.push({ entityType: t.entityType, changed: rows.length > 0 });
  }
  const rules = await sql`
    INSERT INTO pay.kyb_upload_rules (max_bytes, content_types)
    VALUES (${TEST_KYB_UPLOAD_RULES.maxBytes}, ${[...TEST_KYB_UPLOAD_RULES.contentTypes]})
    ON CONFLICT (singleton) DO NOTHING
    RETURNING max_bytes
  `;
  return { types, uploadRules: { changed: rules.length > 0 } };
}
