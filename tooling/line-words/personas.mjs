// Deterministic generator of 100 distinct beginner reader personas per cohort.
// Contains zero names of real or fictional people; readers are identified only by cohort + index.

const EN_ORIGINS = Object.freeze([
  { country: 'United States', firstLanguage: 'English', proficiency: 'native English reader' },
  { country: 'United Kingdom', firstLanguage: 'English', proficiency: 'native English reader' },
  { country: 'Canada', firstLanguage: 'English', proficiency: 'native English reader' },
  { country: 'Australia', firstLanguage: 'English', proficiency: 'native English reader' },
  { country: 'Ireland', firstLanguage: 'English', proficiency: 'native English reader' },
  { country: 'New Zealand', firstLanguage: 'English', proficiency: 'native English reader' },
  { country: 'South Africa', firstLanguage: 'English', proficiency: 'native English reader' },
  { country: 'India', firstLanguage: 'Hindi', proficiency: 'fluent second-language English reader' },
  { country: 'Germany', firstLanguage: 'German', proficiency: 'everyday second-language English reader' },
  { country: 'Brazil', firstLanguage: 'Portuguese', proficiency: 'intermediate English reader' },
  { country: 'Nigeria', firstLanguage: 'Yoruba', proficiency: 'fluent second-language English reader' },
  { country: 'Philippines', firstLanguage: 'Tagalog', proficiency: 'everyday second-language English reader' },
  { country: 'Poland', firstLanguage: 'Polish', proficiency: 'intermediate English reader' },
  { country: 'Mexico', firstLanguage: 'Spanish', proficiency: 'intermediate English reader' },
  { country: 'Indonesia', firstLanguage: 'Indonesian', proficiency: 'intermediate English reader' },
  { country: 'France', firstLanguage: 'French', proficiency: 'everyday second-language English reader' },
  { country: 'Turkey', firstLanguage: 'Turkish', proficiency: 'intermediate English reader' },
  { country: 'Vietnam', firstLanguage: 'Vietnamese', proficiency: 'basic-to-intermediate English reader' },
  { country: 'Spain', firstLanguage: 'Spanish', proficiency: 'everyday second-language English reader' },
  { country: 'Japan', firstLanguage: 'Japanese', proficiency: 'basic-to-intermediate English reader' },
  { country: 'South Korea', firstLanguage: 'Korean', proficiency: 'intermediate English reader' },
  { country: 'Italy', firstLanguage: 'Italian', proficiency: 'intermediate English reader' },
  { country: 'Kenya', firstLanguage: 'Swahili', proficiency: 'fluent second-language English reader' },
  { country: 'Egypt', firstLanguage: 'Arabic', proficiency: 'intermediate English reader' },
  { country: 'Netherlands', firstLanguage: 'Dutch', proficiency: 'fluent second-language English reader' },
  { country: 'Thailand', firstLanguage: 'Thai', proficiency: 'basic-to-intermediate English reader' },
  { country: 'Colombia', firstLanguage: 'Spanish', proficiency: 'basic-to-intermediate English reader' },
  { country: 'Romania', firstLanguage: 'Romanian', proficiency: 'everyday second-language English reader' },
  { country: 'Ukraine', firstLanguage: 'Ukrainian', proficiency: 'intermediate English reader' },
  { country: 'Morocco', firstLanguage: 'Arabic', proficiency: 'basic-to-intermediate English reader' },
  { country: 'Argentina', firstLanguage: 'Spanish', proficiency: 'intermediate English reader' },
  { country: 'Malaysia', firstLanguage: 'Malay', proficiency: 'everyday second-language English reader' },
  { country: 'Pakistan', firstLanguage: 'Urdu', proficiency: 'everyday second-language English reader' },
  { country: 'Bangladesh', firstLanguage: 'Bengali', proficiency: 'basic-to-intermediate English reader' },
  { country: 'China', firstLanguage: 'Mandarin', proficiency: 'basic-to-intermediate English reader' },
  { country: 'United States', firstLanguage: 'Spanish', proficiency: 'everyday second-language English reader' },
  { country: 'United Kingdom', firstLanguage: 'English', proficiency: 'native English reader' },
  { country: 'United States', firstLanguage: 'English', proficiency: 'native English reader' },
  { country: 'Australia', firstLanguage: 'English', proficiency: 'native English reader' },
  { country: 'Canada', firstLanguage: 'French', proficiency: 'everyday second-language English reader' },
]);

const DE_ORIGINS = Object.freeze([
  { country: 'Deutschland (Berlin)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch' },
  { country: 'Deutschland (Bayern)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch' },
  { country: 'Deutschland (NRW)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch' },
  { country: 'Deutschland (Hamburg)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch' },
  { country: 'Deutschland (Sachsen)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch' },
  { country: 'Deutschland (Hessen, ländlich)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch' },
  { country: 'Deutschland (Baden-Württemberg)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch' },
  { country: 'Deutschland (Niedersachsen)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch' },
  { country: 'Österreich (Wien)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch (Österreich)' },
  { country: 'Österreich (Tirol)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch (Österreich)' },
  { country: 'Österreich (Graz)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch (Österreich)' },
  { country: 'Schweiz (Zürich)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch (Schweiz)' },
  { country: 'Schweiz (Basel)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch (Schweiz)' },
  { country: 'Schweiz (Bern)', firstLanguage: 'Deutsch', proficiency: 'Muttersprache Deutsch (Schweiz)' },
  { country: 'Deutschland (Köln)', firstLanguage: 'Türkisch', proficiency: 'Alltagsdeutsch als Zweitsprache' },
  { country: 'Deutschland (München)', firstLanguage: 'Polnisch', proficiency: 'fließendes Alltagsdeutsch' },
  { country: 'Deutschland (Frankfurt)', firstLanguage: 'Arabisch', proficiency: 'einfaches bis mittleres Alltagsdeutsch' },
  { country: 'Deutschland (Berlin)', firstLanguage: 'Russisch', proficiency: 'fließendes Alltagsdeutsch' },
  { country: 'Deutschland (Stuttgart)', firstLanguage: 'Italienisch', proficiency: 'Alltagsdeutsch als Zweitsprache' },
  { country: 'Österreich (Wien)', firstLanguage: 'Kroatisch', proficiency: 'fließendes Alltagsdeutsch' },
  { country: 'Deutschland (Leipzig)', firstLanguage: 'Ukrainisch', proficiency: 'einfaches bis mittleres Alltagsdeutsch' },
  { country: 'Deutschland (Düsseldorf)', firstLanguage: 'Rumänisch', proficiency: 'Alltagsdeutsch als Zweitsprache' },
  { country: 'Schweiz (Zürich)', firstLanguage: 'Englisch', proficiency: 'einfaches bis mittleres Alltagsdeutsch' },
  { country: 'Deutschland (Hamburg)', firstLanguage: 'Spanisch', proficiency: 'Alltagsdeutsch als Zweitsprache' },
  { country: 'Deutschland (Berlin)', firstLanguage: 'Vietnamesisch', proficiency: 'Alltagsdeutsch als Zweitsprache' },
  { country: 'Deutschland (Bremen)', firstLanguage: 'Griechisch', proficiency: 'fließendes Alltagsdeutsch' },
]);

const AGES = Object.freeze([19, 21, 22, 24, 25, 27, 28, 30, 31, 33, 35, 37, 39, 41, 43, 45, 48, 51, 54, 57, 60, 63, 67, 71]);

const EN_EXPERIENCE = Object.freeze([
  'never traded before; only uses a regular bank app for salary and rent',
  'never traded before; keeps savings in a plain checking account and dislikes financial jargon',
  'never traded before; downloaded a money app this week out of curiosity',
  'never traded before; intimidated by investing apps and worries about hidden fees or traps',
  'never traded before; uses a simple mobile wallet for everyday bills only',
  'traded a little; bought a small amount of Bitcoin once on a beginner phone app',
  'traded a little; bought two index funds last year but does not know trader terms',
  'traded a little; tried buying a stock once and lost $40, still unsure how orders work',
]);

const DE_EXPERIENCE = Object.freeze([
  'hat noch nie gehandelt; nutzt nur normales Online-Banking für Gehalt und Miete',
  'hat noch nie gehandelt; spart nur auf dem Girokonto und kennt keine Börsenbegriffe',
  'hat noch nie gehandelt; hat die App diese Woche aus Neugier installiert',
  'hat noch nie gehandelt; hat Respekt vor Geld-Apps und Angst vor falschen Klicks',
  'hat noch nie gehandelt; überweist sonst nur Rechnungen vom Handy',
  'hat ein wenig gehandelt; einmal für 100 Euro Bitcoin in einer einfachen App gekauft',
  'hat ein wenig gehandelt; letztes Jahr einen ETF gekauft, kennt aber keine Trading-Fachwörter',
  'hat ein wenig gehandelt; einmal eine Aktie gekauft, etwas verloren und noch unsicher bei Orders',
]);

const EN_STATES = Object.freeze([
  'hurried on a noisy train commute, skimming quickly on a small phone screen',
  'tired and tense after losing money earlier today',
  'sleepy late at night in bed, reading half-awake',
  'anxious about paying next week’s rent and bills, nervous about losing money',
  'rushing right before a work shift, giving the line only three seconds',
  'skeptical after feeling misled by a finance app in the past',
  'distracted while cooking dinner, glancing quickly at the screen',
  'calm and careful, reading every word slowly and literally',
  'stressed after a long workday, low patience for vague wording',
  'nervous beginner worried about clicking a button that silently moves or sells money',
  'overconfident skimmer who looks mostly at the button and glances at the line',
  'curious and relaxed on a quiet morning, trying to understand what the app means',
  'mildly frustrated after an earlier mistake and eager to avoid another one',
  'multitasking at a desk between messages, reading rapidly',
]);

const DE_STATES = Object.freeze([
  'in Eile in der vollen Bahn, überfliegt den Text schnell am Handy',
  'müde und angespannt nach einem Verlust früher am Tag',
  'spät abends müde im Bett, liest nur halb wach',
  'besorgt wegen der Miete nächste Woche, sehr vorsichtig mit jedem Euro',
  'unter Zeitdruck kurz vor der Arbeit, schaut nur drei Sekunden hin',
  'skeptisch nach einer schlechten Erfahrung mit einer unklaren Finanz-App',
  'abgelenkt beim Kochen, wirft nur einen kurzen Blick aufs Display',
  'ruhig und gründlich, liest jedes Wort wörtlich',
  'gestresst nach einer langen Schicht, wenig Geduld für unklare Sätze',
  'nervöser Einsteiger mit Angst, versehentlich Geld zu verschieben oder zu verkaufen',
  'ungeduldig, schaut zuerst auf den Button und überfliegt den Satz nur grob',
  'entspannt am ruhigen Morgen, möchte genau verstehen was passiert',
  'leicht verunsichert nach einem früheren Fehler, will nichts falsch machen',
  'nebenbei am Schreibtisch zwischen Nachrichten, liest sehr schnell',
]);

const EN_HABITS = Object.freeze([
  'reads every word very literally on first glance',
  'looks at the button first and glances at the sentence second',
  'translates English phrases word-for-word from their first language when unsure',
  'skims the sentence in two seconds without rereading',
  'stops and questions any unfamiliar or vague word',
  'reads slowly from start to finish and tries to picture the exact result',
  'focuses mostly on dollar numbers and percentages',
  'reads questions carefully and expects the button to answer the question directly',
]);

const DE_HABITS = Object.freeze([
  'nimmt jedes Wort beim ersten Lesen sehr wörtlich',
  'schaut zuerst auf den Button und überfliegt den Satz danach',
  'stolpert leicht über englische Lehnwörter oder mehrdeutige Wörter',
  'überfliegt den Satz in zwei Sekunden ohne nochmal zu lesen',
  'hakt bei jedem unklaren Wort oder Fachbegriff sofort nach',
  'liest langsam von vorn bis hinten und stellt sich das Ergebnis genau vor',
  'achtet zuerst auf Zahlen, Beträge und Prozente',
  'liest Fragen genau und erwartet, dass der Button direkt zur Frage passt',
]);

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const KNOWN_COHORT_OFFSETS = Object.freeze({
  calibration: 0,
  'en-c1': 1,
  'en-c2': 2,
  'en-c3': 3,
  'en-c4': 4,
  'de-c1': 11,
  'de-c2': 12,
  'de-c3': 13,
  'de-c4': 14,
});

function cohortOffset(cohortId) {
  if (Object.hasOwn(KNOWN_COHORT_OFFSETS, cohortId)) return KNOWN_COHORT_OFFSETS[cohortId];
  return 100 + (fnv1a(cohortId) % 997);
}

/**
 * Build a deterministic, zero-name cohort of `count` distinct beginner personas.
 * Different `cohortId` values yield strictly disjoint persona IDs and distinct trait combinations.
 */
export function buildCohort(cohortId, { language = 'en', count = 100 } = {}) {
  const isDe = language === 'de';
  const origins = isDe ? DE_ORIGINS : EN_ORIGINS;
  const experiencePool = isDe ? DE_EXPERIENCE : EN_EXPERIENCE;
  const statePool = isDe ? DE_STATES : EN_STATES;
  const habitPool = isDe ? DE_HABITS : EN_HABITS;
  const off = cohortOffset(cohortId);

  const usedSignatures = new Set();
  const list = [];
  for (let i = 0; i < count; i += 1) {
    let bump = 0;
    let profile = null;
    while (!profile) {
      const n = i + bump * 101;
      const origin = origins[(n * 7 + off * 13) % origins.length];
      const age = AGES[(n * 5 + off * 11 + Math.floor(n / origins.length)) % AGES.length];
      const experience = experiencePool[(n * 3 + off * 7 + Math.floor(n / 17)) % experiencePool.length];
      const state = statePool[(n * 11 + off * 5 + Math.floor(n / 13)) % statePool.length];
      const habit = habitPool[(n * 13 + off * 3 + Math.floor(n / 9)) % habitPool.length];
      const sig = `${origin.country}|${origin.firstLanguage}|${age}|${experience}|${state}|${habit}`;
      if (!usedSignatures.has(sig)) {
        usedSignatures.add(sig);
        profile = {
          id: `${cohortId}-${String(i + 1).padStart(3, '0')}`,
          cohort: cohortId,
          index: i + 1,
          language: isDe ? 'de' : 'en',
          age,
          country: origin.country,
          firstLanguage: origin.firstLanguage,
          proficiency: origin.proficiency,
          tradingExperience: experience,
          state,
          readingHabit: habit,
          signature: sig,
        };
      }
      bump += 1;
    }
    list.push(profile);
  }
  return Object.freeze(list);
}
