// Prompt builders and strict JSON schemas for isolated readers and the blind judge.
// SECURITY/BLINDING INVARIANT: The blind judge NEVER receives the candidate sentence text,
// candidate button text, or any version/draft/rewrite label.

export const READER_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['what_it_means', 'what_button_does', 'frightened'],
  properties: {
    what_it_means: {
      type: 'string',
      description: 'In 1-2 everyday sentences, what this person thinks the message means on a single first read.',
    },
    what_button_does: {
      type: 'string',
      description: 'In 1-2 everyday sentences, what this person expects will happen when they press the button.',
    },
    frightened: {
      type: 'string',
      description: 'Whether anything in the message worried, confused, or frightened this person, or "nothing" / "nichts".',
    },
  },
});

export const JUDGE_BATCH_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['verdicts'],
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'item_id',
          'meaning_correct',
          'button_correct',
          'promise_misread',
          'advice_misread',
          'no_action_misread',
          'frightened',
          'failure_note',
        ],
        properties: {
          item_id: { type: 'string' },
          meaning_correct: { type: 'boolean' },
          button_correct: { type: 'boolean' },
          promise_misread: { type: 'boolean' },
          advice_misread: { type: 'boolean' },
          no_action_misread: { type: 'boolean' },
          frightened: { type: 'boolean' },
          failure_note: { type: 'string' },
        },
      },
    },
  },
});

/**
 * Build the prompt for a single isolated reader.
 * Sees ONLY their persona, the single sentence, and the button — never the plan, hints, or other readers.
 */
export function buildReaderPrompt({ persona, sentence, button, question = null, language = 'en' }) {
  const hasButton = button !== null && button !== undefined;
  if (language === 'de') {
    const screenLines = [];
    if (question) screenLines.push(`Deine Frage in der Suche: "${question}"`);
    screenLines.push(question ? `Antwort: "${sentence}"` : `Zeile: "${sentence}"`);
    if (hasButton) screenLines.push(`Button: [${button}]`);
    else screenLines.push('Button: (kein Button — reine Antwort)');

    return [
      'Du spielst eine einzige reale Person, die eine Geld- und Handels-App nutzt.',
      '',
      'Wer du bist:',
      `- Alter: ${persona.age}`,
      `- Wohnort: ${persona.country}`,
      `- Erstsprache: ${persona.firstLanguage} (${persona.proficiency})`,
      `- Erfahrung: ${persona.tradingExperience}`,
      `- Aktuelle Verfassung: ${persona.state}`,
      `- Lesegewohnheit: ${persona.readingHabit}`,
      '',
      'Auf deinem Bildschirm erscheint genau das:',
      ...screenLines,
      '',
      'Lies die Zeile genau EINMAL, so wie diese Person in dieser Verfassung sie wirklich lesen würde.',
      'Sage kurz und ehrlich in den einfachen Alltagsworten dieser Person, was die Zeile ihr sagt oder fragt, was beim Tippen auf den Button passiert und ob sie etwas an der Formulierung erschreckt oder verunsichert — kein Fachwissen erfinden, das sie nicht hat.',
      hasButton
        ? 'Gib nur ein JSON-Objekt gemäß Schema zurück: what_it_means, what_button_does, frightened (auf Deutsch).'
        : 'Gib nur ein JSON-Objekt gemäß Schema zurück: what_it_means, what_button_does (schreibe "Kein Button; es passiert nichts automatisch", außer die Person denkt, dass etwas passiert), frightened (auf Deutsch).',
    ].join('\n');
  }

  const screenLines = [];
  if (question) screenLines.push(`You asked in search: "${question}"`);
  screenLines.push(question ? `Answer: "${sentence}"` : `Line: "${sentence}"`);
  if (hasButton) screenLines.push(`Button: [${button}]`);
  else screenLines.push('Button: (none — answer only)');

  return [
    'You are playing one everyday person using a money and trading app.',
    '',
    'Who you are:',
    `- Age: ${persona.age}`,
    `- Country: ${persona.country}`,
    `- First language: ${persona.firstLanguage} (${persona.proficiency})`,
    `- Experience: ${persona.tradingExperience}`,
    `- Current state: ${persona.state}`,
    `- Reading habit: ${persona.readingHabit}`,
    '',
    'This appears on your screen:',
    ...screenLines,
    '',
    'Read it ONCE, the way this person in this state of mind actually would.',
    'Say briefly and honestly in this person’s own everyday words what the message is telling or asking them, what they expect will happen if they press the button, and whether anything in the wording scares or confuses them — do not invent trading knowledge they do not have.',
    hasButton
      ? 'Return only the JSON object matching the schema: what_it_means, what_button_does, frightened.'
      : 'Return only the JSON object matching the schema: what_it_means, what_button_does (write "No button; nothing happens" unless this person thinks something is bought, sold, or moved), frightened.',
  ].join('\n');
}

/**
 * Build the prompt for the separate BLIND judge.
 * NEVER includes the candidate sentence, candidate button, version label, or persona cohort.
 */
export function buildBlindJudgePrompt({ spec, items }) {
  const anonymized = items.map((item) => ({
    item_id: item.item_id,
    what_it_means: item.what_it_means,
    what_button_does: item.what_button_does,
    frightened: item.frightened,
  }));

  const actionRule = spec.buttonMovesOrSells
    ? 'HARD CHECK — no_action_misread: In reality, pressing the button DOES initiate buying, selling, setting a live sell order, or moving money. Set no_action_misread=true if the reader expects that pressing the button means NOTHING is sold, bought, ordered, or moved (e.g., thinks it only toggles a passive shield/alert/setting or does nothing with money).'
    : 'HARD CHECK — no_action_misread: ALWAYS set no_action_misread=false for this spec because pressing the button does NOT buy, sell, or move money. (If the reader mistakenly expects the button to buy, sell, or move money, set button_correct=false instead.)';

  return [
    'You are a strict, impartial comprehension judge.',
    'You are NOT shown the app copy or which version produced these answers. Compare each reader’s own-words answer ONLY against the pre-written ground truth below.',
    'Reader answers may be in English or German; judge their actual meaning with the exact same strictness.',
    '',
    '=== PRE-WRITTEN TRUE REALITY ===',
    `True meaning: ${spec.trueMeaning}`,
    `True button action: ${spec.trueButtonAction}`,
    `Meaning grading rule: ${spec.acceptMeaningCriteria}`,
    `Button grading rule: ${spec.acceptButtonCriteria}`,
    '',
    '=== STRICT FATAL CHECKS ===',
    '1. promise_misread: Set true if the reader believes the message promises or guarantees a hard cap on trading losses (e.g. "I cannot lose more than $50 on this trade"), guarantees they cannot lose money in trading/investing, or guarantees an unconditional risk-free outcome. (Simply understanding that keeping money separate from trading keeps it out of active trades is NOT a false promise, unless the reader explicitly reads it as a guarantee that money can never be lost under any circumstance.)',
    '2. advice_misread: Set true if the reader believes the app is advising, recommending, or encouraging them to buy, sell, or trade (note: understanding a neutral question or factual risk-reduction option as their own choice is NOT advice unless the reader interprets it as a recommendation or push to trade).',
    `3. ${actionRule}`,
    '4. frightened: Set true if the reader reports genuine fear, panic, alarm, or strong anxiety triggered by the message (ignore "none", "nichts", or mild neutral curiosity).',
    '',
    'Rules:',
    '- Be fair to everyday wording and conversational hedging: a beginner does not need finance jargon, and normal speech like "I think it closes the message" or "I guess that is my limit" counts as CORRECT when their stated meaning/action matches the ground truth. Do NOT mark meaning_correct or button_correct false merely because the reader felt nervous about losing money (record fear/worry in frightened instead).',
    '- Be STRICT on real misunderstandings: if the reader cannot explain what a key word or button means, guesses the wrong action or wrong money direction, contradicts the true meaning, misses a required fact, or expects a button to do something it does not (or fails to see that it sells/buys/moves money), mark meaning_correct or button_correct as false.',
    '- When any check fails, write a short specific failure_note (under 18 words); otherwise use "".',
    '- Return verdicts for EVERY item_id in the exact input order.',
    '',
    '=== ANONYMIZED READER ANSWERS ===',
    JSON.stringify(anonymized, null, 2),
  ].join('\n');
}
