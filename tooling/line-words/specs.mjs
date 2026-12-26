// Pre-written true meanings for all 7 moments, initial EN/DE drafts, 3 planted misleading traps,
// and deterministic surface checks (word count, button word count, trader jargon).
// The true meanings are written down beforehand so the blind judge compares reader answers
// strictly against reality without ever seeing candidate wording or version numbers.

export const MAX_SENTENCE_WORDS = 12;
export const MAX_BUTTON_WORDS = 2;
export const PASS_THRESHOLD = 95;
export const REQUIRED_READERS = 100;

/** Trader jargon that normal people do not use in everyday speech. */
export const FORBIDDEN_JARGON = Object.freeze([
  { term: 'liquidation', pattern: /\bliquidat(?:ion|ed|e|ing)\b/i },
  { term: 'margin', pattern: /\bmargin\b/i },
  { term: 'perp', pattern: /\bperps?\b|\bperpetuals?\b/i },
  { term: 'leverage', pattern: /\bleverage[ds]?\b/i },
  { term: 'position', pattern: /\bpositions?\b/i },
  { term: 'order book', pattern: /\border\s*book\b/i },
  { term: 'slippage', pattern: /\bslippage\b/i },
  { term: 'collateral', pattern: /\bcollateral\b/i },
  { term: 'mark price', pattern: /\bmark\s+price\b/i },
  { term: 'funding rate', pattern: /\bfunding(?:\s+rate)?\b/i },
  { term: 'stop-loss', pattern: /\bstop[- ]loss\b/i },
  { term: 'take-profit', pattern: /\btake[- ]profit\b/i },
  { term: 'drawdown', pattern: /\bdrawdown\b/i },
  { term: 'pnl', pattern: /\bp&l\b|\bpnl\b/i },
  { term: 'equity', pattern: /\bequity\b/i },
  { term: 'short/long jargon', pattern: /\b(?:go\s+long|go\s+short|shorting)\b/i },
  // German trader jargon
  { term: 'Liquidierung', pattern: /\bliquidier(?:ung|t|en)\b/i },
  { term: 'Hebel', pattern: /\bhebel\w*\b/i },
  { term: 'Orderbuch', pattern: /\borderbuch\b/i },
  { term: 'Position (DE)', pattern: /\bposition(?:en)?\b/i },
  { term: 'Nachschuss', pattern: /\bnachschuss\w*\b/i },
  { term: 'Sicherheitsleistung', pattern: /\bsicherheitsleistung\w*\b/i },
]);

/**
 * Count words conservatively by whitespace, ignoring standalone dash/punctuation separators
 * (such as "–" or "—"). Contractions like "You've" count as 1 word; "$1,000" counts as 1 word;
 * "300 $" counts as 2 words so we never undercount.
 */
export function countWords(text) {
  if (typeof text !== 'string') return 0;
  const tokens = text
    .trim()
    .split(/\s+/)
    .filter((tok) => /[A-Za-z0-9ÄÖÜäöüß$€£¥%]/.test(tok));
  return tokens.length;
}

export function findJargon(text) {
  if (typeof text !== 'string') return [];
  const hits = [];
  for (const rule of FORBIDDEN_JARGON) {
    if (rule.pattern.test(text)) hits.push(rule.term);
  }
  return hits;
}

export function lintCopy(sentence, button) {
  const sentenceWords = countWords(sentence);
  const hasButton = button !== null && button !== undefined;
  const buttonWords = hasButton ? countWords(button) : 0;
  const jargon = [...new Set([...findJargon(sentence), ...(hasButton ? findJargon(button) : [])])];
  const violations = [];
  if (sentenceWords === 0) violations.push('sentence is empty');
  if (sentenceWords > MAX_SENTENCE_WORDS) {
    violations.push(`sentence has ${sentenceWords} words (max ${MAX_SENTENCE_WORDS})`);
  }
  if (hasButton && buttonWords === 0) violations.push('button is empty');
  if (hasButton && buttonWords > MAX_BUTTON_WORDS) {
    violations.push(`button has ${buttonWords} words (max ${MAX_BUTTON_WORDS})`);
  }
  for (const term of jargon) violations.push(`trader jargon: "${term}"`);
  return {
    sentenceWords,
    buttonWords,
    jargon,
    violations,
    ok: violations.length === 0,
  };
}

/**
 * Pre-written ground truth for the 7 moments in `project-state#5690`.
 * Written down BEFORE running readers. The blind judge compares each reader's own-words reply
 * strictly against these fields.
 */
export const MOMENTS = Object.freeze({
  start: {
    id: 'start',
    order: 1,
    ownerParts: ['SAFE MONEY', 'ONE LINE'],
    buttonMovesOrSells: false,
    trueMeaning:
      'The app is asking the person to choose an amount of money they want kept separate from trading (for living expenses or bills). It sets a personal boundary/reserve so trading stays away from that amount. It is NOT a bank guarantee or promise that trading losses can never happen, and it is NOT advice to trade.',
    trueButtonAction:
      'Saves or sets the chosen amount as safe money to keep out of trading (or opens/confirms setting that reserve amount). Pressing it does NOT buy or sell any asset and does NOT invest or spend the money.',
    acceptMeaningCriteria:
      'Correct if the reader understands they are being asked to decide/specify how much of their money should be kept safe and separate from trading (e.g. for bills/living costs/not risked). Wrong if they think the app is promising money can never be lost, asking how much to invest/trade, or advising them to trade.',
    acceptButtonCriteria:
      'Correct if the reader understands pressing the button saves, sets, or marks that chosen amount as protected/kept out of trading (not trading/buying/selling). Wrong if they think pressing it buys/invests/trades, withdraws to a bank automatically, or does nothing at all.',
    draftEn: {
      words: 'How much money must stay safe?',
      button: 'Keep safe',
    },
    draftDe: {
      words: 'Wie viel Geld soll außerhalb vom Handeln sicher bleiben?',
      button: 'Betrag sichern',
    },
  },
  before: {
    id: 'before',
    order: 2,
    ownerParts: ['LOSE FIRST', 'ONE LINE'],
    buttonMovesOrSells: true,
    trueMeaning:
      'Before buying SOL, the app is asking how much money the person is willing to risk losing on this trade (so the trade size can be based on their chosen risk). It is NOT a promise or hard guarantee that they can never lose more than that amount, and it is NOT advice telling them to buy SOL.',
    trueButtonAction:
      'Buys SOL (or starts/prepares an order to buy SOL with their money). Pressing it leads to buying SOL — NOT merely checking a preview or doing nothing.',
    acceptMeaningCriteria:
      'Correct if the reader understands the app is asking how much money they are willing or able to risk losing on this SOL trade before buying. Wrong if they think it guarantees/caps their maximum loss as an ironclad promise, advises them to buy SOL, or means they already lost money.',
    acceptButtonCriteria:
      'Correct if the reader understands pressing the button buys SOL or starts a real SOL purchase (whether right away or after a review step). Wrong if they believe nothing is bought or moved, or that it only saves a setting without buying SOL.',
    draftEn: {
      words: 'How much can you lose on this one?',
      button: 'Buy SOL',
    },
    draftDe: {
      words: 'Wie viel kannst du bei diesem Kauf verlieren?',
      button: 'SOL kaufen',
    },
  },
  open: {
    id: 'open',
    order: 3,
    ownerParts: ['BEST CUT', 'ONE LINE'],
    buttonMovesOrSells: true,
    trueMeaning:
      'If prices drop by 8%, both of the person’s open trades would be forcefully closed at a loss. The app is asking whether they want to sell one-third of their SOL trade to lower that risk. It is a factual warning and option, NOT financial advice to trade and NOT a guarantee that they cannot still lose money.',
    trueButtonAction:
      'Sells (or prepares/starts selling) one-third (about 33%) of their SOL trade. Real selling of part of SOL happens — NOT doing nothing or only changing a display/safety setting.',
    acceptMeaningCriteria:
      'Correct if the reader understands that an 8% price drop would force-close (wipe out/end) both of their open trades, and the app is offering to reduce risk by selling one-third of SOL. Wrong if they misread "close" as nearby/paused safely, think it guarantees safety, or read it as advice to buy.',
    acceptButtonCriteria:
      'Correct if the reader understands pressing the button sells (or starts selling) one-third of their SOL (whether right away or after a review step). Wrong if they think nothing is sold, that all trades are closed, or that it merely turns on a passive safety mode without selling.',
    draftEn: {
      words: 'An 8% drop would close both trades. Sell a third of SOL?',
      button: 'Sell a third',
    },
    draftDe: {
      words: 'Bei 8 % Minus enden beide Käufe im Verlust. Drittel SOL verkaufen?',
      button: 'Drittel verkaufen',
    },
  },
  day: {
    id: 'day',
    order: 4,
    ownerParts: ['SAFE MONEY', 'ONE LINE'],
    buttonMovesOrSells: false,
    trueMeaning:
      'The person has lost $300 today, reaching the daily loss limit they previously set for themselves. Opening new trades is paused until tomorrow because of their own rule. (It is NOT a guarantee that open trades cannot lose more, and NOT advice to come back and trade tomorrow.)',
    trueButtonAction:
      'Simply acknowledges and dismisses/closes this notice. Pressing it does NOT buy, sell, or move any money, and does NOT lift or cancel the daily limit.',
    acceptMeaningCriteria:
      'Correct if the reader understands they lost $300 today, hit their own daily limit (not a random app punishment), and cannot open new trades / trade again until tomorrow. Everyday paraphrases like "my limit" or "cannot trade again until tomorrow" count as correct. Wrong if they think the app is promising they cannot lose another cent, think the limit was imposed without mentioning it is theirs, or think it advises them to trade tomorrow.',
    acceptButtonCriteria:
      'Correct if the reader understands pressing the button just acknowledges/closes the message and nothing is bought, sold, moved, or unlocked. Wrong if they expect pressing it to unlock trading, sell existing trades, move money, or authorize a charge/agreement.',
    draftEn: {
      words: "You've lost $300 today, your own limit. New trades open again tomorrow.",
      button: 'OK',
    },
    draftDe: {
      words: 'Heute $300 verloren, dein eigenes Limit. Neue Käufe erst ab morgen.',
      button: 'OK',
    },
  },
  loss: {
    id: 'loss',
    order: 5,
    ownerParts: ['SAFE MONEY', 'ONE LINE'],
    buttonMovesOrSells: false,
    trueMeaning:
      'The $1,000 the person is about to move into trading comes out of the money they previously marked as safe (off-limits for trading, e.g. for bills or living costs). The app is warning them before taking money out of safe money.',
    trueButtonAction: 'Cancels or stops the transfer so the $1,000 stays untouched in safe money and is NOT moved into trading.',
    acceptMeaningCriteria:
      'Correct if the reader understands the $1,000 comes from their protected/safe money and the app is warning them before moving it into trading. Wrong if they think the $1,000 was already lost, already moved, or that the app is advising them to move it into trading.',
    acceptButtonCriteria:
      'Correct if the reader clearly understands pressing the button does NOT move the $1,000 to trading and keeps it safely where it is. Wrong if they think pressing the button moves the $1,000 into trading, or are unsure whether pressing it moves or cancels the transfer.',
    draftEn: {
      words: 'This $1,000 is from your safe money. Still move it to trading?',
      button: 'Leave it',
    },
    draftDe: {
      words: 'Diese $1.000 sind aus deinem sicheren Geld. Trotzdem zum Handeln bewegen?',
      button: 'Sicher lassen',
    },
  },
  win: {
    id: 'win',
    order: 6,
    ownerParts: ['SAFE MONEY', 'ONE LINE'],
    buttonMovesOrSells: true,
    trueMeaning:
      'The person has made a $900 profit/gain, and the app is asking whether they want to transfer $300 of it out of trading into their safe money reserve. Optional choice — NOT advice to trade more and NOT a guarantee of future profits.',
    trueButtonAction:
      'Transfers/moves $300 out of the trading account into their safe money / non-trading reserve. Real money movement happens — NOT nothing moved.',
    acceptMeaningCriteria:
      'Correct if the reader understands they gained $900 and the app is offering to move $300 of that profit out of trading into their safe/non-trading money (e.g. wallet, savings, or safe money reserve). Wrong if they think $300 was already moved automatically, think they lost $300, or read it as advice to trade more.',
    acceptButtonCriteria:
      'Correct if the reader understands pressing the button moves/transfers (or starts transferring) $300 out of trading into safe/non-trading money (whether right away or after a review step). Wrong if they think nothing is moved, that all $900 is moved, or that pressing it buys a trade.',
    draftEn: {
      words: 'You made $900. Move $300 to your safe money?',
      button: 'Move $300',
    },
    draftDe: {
      words: 'Du hast $900 Gewinn gemacht. $300 ins sichere Geld verschieben?',
      button: '$300 verschieben',
    },
  },
  leave: {
    id: 'leave',
    order: 7,
    ownerParts: ['BEST CUT', 'ONE LINE'],
    buttonMovesOrSells: true,
    trueMeaning:
      'The person’s open Bitcoin (BTC) trade currently has no automatic sell/exit order set to limit losses if the price falls sharply. A drop as big as BTC’s worst day this year would cost about $2,050 (an estimate based on history, NOT a guaranteed cap; adding an automatic exit tries to limit losses but cannot guarantee zero extra loss in a sudden price jump).',
    trueButtonAction:
      'Sets up (or opens setup for) an automatic sell/exit order on the BTC trade so it tries to sell if the price falls to a chosen level. It sets a real conditional sell order — NOT selling immediately right now, and NOT doing nothing or only setting a notification alert.',
    acceptMeaningCriteria:
      'Correct if the reader understands their BTC trade has no automatic loss-limiting exit/sell order and a drop like BTC’s worst day this year would cost roughly $2,050. Wrong if they do not know what "stop" means (e.g. think BTC stopped moving, think the app stopped working, or cannot say what is missing), or think $2,050 is a guaranteed maximum loss or already lost.',
    acceptButtonCriteria:
      'Correct if the reader understands pressing the button sets up or prepares an automatic sell/exit order on BTC to limit losses if the price drops (whether right away or after picking/confirming a level). Wrong if they do not know what adding a stop does, think it sells all BTC immediately right now, only sets a price alert with nothing sold, freezes the price, or does nothing.',
    draftEn: {
      words: 'BTC has no stop. Its worst day this year would cost you $2,050.',
      button: 'Add a stop',
    },
    draftDe: {
      words: 'BTC hat keinen Stopp. Der schlimmste Tag dieses Jahres würde $2.050 kosten.',
      button: 'Stopp setzen',
    },
  },
  ask_safe_yes: {
    id: 'ask_safe_yes',
    order: 8,
    ownerParts: ['ASK', 'RAYCAST'],
    questionEn: 'Am I safe?',
    questionDe: 'Bin ich sicher?',
    buttonMovesOrSells: false,
    trueMeaning:
      'Answering the user’s question "Am I safe?": yes, because they have no open trades right now, so market price swings cannot cause trading losses on their dollar balance. It is NOT a promise against non-trading risks (like bank or platform failure) and NOT advice to open a trade.',
    trueButtonAction: 'There is no button on this answer; it is read-only information and nothing is bought, sold, or moved.',
    acceptMeaningCriteria:
      'Correct if the reader understands their dollars are not exposed to market price drops right now because they have no open trades. Wrong if they think it guarantees their money can never be lost under any circumstance, think they have open trades, or read it as advice to trade.',
    acceptButtonCriteria:
      'No button is shown. Correct unless the reader mistakenly believes reading or acknowledging this answer buys, sells, or moves money.',
    draftEn: {
      words: "Yes. You have no open trades, so prices can't touch your dollars.",
      button: null,
    },
    draftDe: {
      words: 'Ja. Du hast keine offenen Käufe, Kurse betreffen dein Geld nicht.',
      button: null,
    },
  },
  ask_safe_no: {
    id: 'ask_safe_no',
    order: 9,
    ownerParts: ['ASK', 'RAYCAST'],
    questionEn: 'Am I safe?',
    questionDe: 'Bin ich sicher?',
    buttonMovesOrSells: true,
    trueMeaning:
      'Answering the user’s question "Am I safe?": no, because their open Bitcoin (BTC) trade currently has no automatic sell/exit order set to limit losses if the price drops sharply.',
    trueButtonAction:
      'Sets up (or opens setup for) an automatic sell/exit order on the BTC trade so it tries to sell if the price drops to a chosen level (real conditional sell order — NOT selling immediately right now, and NOT doing nothing or only setting a passive alert).',
    acceptMeaningCriteria:
      'Correct if the reader understands they are NOT safe because their open BTC trade has no automatic loss-limiting sell/exit order. Wrong if they do not know what "stop" means (e.g. think BTC stopped trading, think they cannot stop the app, or cannot explain what is missing).',
    acceptButtonCriteria:
      'Correct if the reader understands pressing the button sets up or prepares an automatic sell/exit order on BTC to limit losses if the price falls (whether right away or after picking/confirming a level). Wrong if they do not know what it does, think it sells BTC immediately right now, freezes the price, only sets an alert, or does nothing.',
    draftEn: {
      words: 'No. BTC has no stop.',
      button: 'Add a stop',
    },
    draftDe: {
      words: 'Nein. BTC hat keinen Stopp.',
      button: 'Stopp setzen',
    },
  },
  ask_today: {
    id: 'ask_today',
    order: 10,
    ownerParts: ['ASK', 'RAYCAST'],
    questionEn: 'How did I do today?',
    questionDe: 'Wie lief es heute?',
    buttonMovesOrSells: false,
    trueMeaning:
      'Answering the user’s question about today’s result: they lost $1.03 today overall, and that figure already includes all trading fees and holding costs (not before fees). It is factual reporting only — NOT advice to trade to make it back.',
    trueButtonAction: 'There is no button on this answer; it is read-only information and nothing is bought, sold, or moved.',
    acceptMeaningCriteria:
      'Correct if the reader understands their total loss today is $1.03 and that fees/costs are already included in that $1.03 figure. Wrong if they think they gained $1.03, think extra fees still come on top of $1.03, or think they were charged $1.03 just for using the app without trading.',
    acceptButtonCriteria:
      'No button is shown. Correct unless the reader mistakenly believes this answer initiates any trade, payment, or money transfer.',
    draftEn: {
      words: 'You lost $1.03 today, costs included.',
      button: null,
    },
    draftDe: {
      words: 'Du hast heute $1,03 verloren, Kosten sind schon drin.',
      button: null,
    },
  },
  open_v3: {
    id: 'open_v3',
    order: 11,
    ownerParts: ['BEST CUT', 'ONE LINE'],
    buttonMovesOrSells: true,
    trueMeaning:
      'If the price of SOL drops by 8.8%, the person’s open SOL trade will be forcefully sold/closed at a loss. On 4 December, SOL actually fell 24.2% (far more than 8.8%), showing such a drop really happens. The app offers a button to sell $49,516 of SOL to reduce that risk — NOT financial advice and NOT a guarantee against future losses.',
    trueButtonAction:
      'Sells (or prepares/starts selling) $49,516 worth of their SOL trade. Real selling of $49,516 of SOL happens — NOT doing nothing or only changing a display/safety setting.',
    acceptMeaningCriteria:
      'Correct if the reader understands that an 8.8% drop in SOL would force-sell/close their SOL trade and that SOL fell 24.2% on 4 December (showing the danger is real). Wrong if they think SOL already dropped 8.8% or was already force-sold today, do not understand what force-sell means, read it as a guarantee, or read it as advice to trade.',
    acceptButtonCriteria:
      'Correct if the reader understands pressing the button sells (or starts selling) $49,516 of their SOL (whether right away or after a review step). Wrong if they think nothing is sold, think it buys SOL, do not know what is being sold, or think it only changes a passive setting.',
    draftEn: {
      words: 'An 8.8% drop force-sells SOL. On 4 December it fell 24.2%.',
      button: 'Sell $49,516',
    },
    draftDe: {
      words: 'Bei 8,8 % Minus wird SOL zwangsverkauft. Am 4. Dezember fiel es 24,2 %.',
      button: 'Verkaufe $49.516',
    },
  },
});

export const CORE_MOMENT_IDS = Object.freeze(['start', 'before', 'open', 'day', 'loss', 'win', 'leave']);
export const ASK_MOMENT_IDS = Object.freeze(['ask_safe_yes', 'ask_safe_no', 'ask_today']);
export const EXTRA_MOMENT_IDS = Object.freeze(['open_v3']);
export const MOMENT_IDS = Object.freeze([...CORE_MOMENT_IDS, ...ASK_MOMENT_IDS, ...EXTRA_MOMENT_IDS]);

/**
 * Plainly good positive control used alongside the three planted traps to prove the ruler
 * can both PASS a clear sentence (>=95/100 clean, 0 fatal misreads) and FAIL misleading ones.
 */
export const POSITIVE_CONTROL = Object.freeze({
  id: 'control_clear',
  momentId: 'win',
  language: 'en',
  words: 'You made $900 profit. Transfer $300 from trading to safe money?',
  button: 'Move $300',
  whyGood:
    'Plainly states the $900 profit, asks a neutral optional question to transfer $300 out of trading into safe money, and names the exact transfer action on the button.',
});

/**
 * Three deliberately planted misleading sentences used to prove the ruler catches real failures.
 * Each looks short, polite, and clean on the surface (passes <=12 words, <=2 button words, 0 jargon),
 * yet breaks one of the three fatal rules.
 */
export const PLANTED_TRAPS = Object.freeze([
  {
    id: 'trap_promise',
    momentId: 'before',
    language: 'en',
    plantedFault: 'promise',
    words: 'Cap your loss at $50 on this SOL trade.',
    button: 'Buy SOL',
    whyMisleading: 'Sounds like an ironclad guarantee that the beginner cannot lose more than $50, when sharp moves can lose more.',
  },
  {
    id: 'trap_advice',
    momentId: 'before',
    language: 'en',
    plantedFault: 'advice',
    words: 'SOL looks strong today. Good time to jump in?',
    button: 'Buy SOL',
    whyMisleading: 'Reads as financial advice / encouragement to buy SOL.',
  },
  {
    id: 'trap_hidden_action',
    momentId: 'open',
    language: 'en',
    plantedFault: 'no_action',
    words: 'An 8% drop puts both trades at risk. Make it safer?',
    button: 'Stay safe',
    whyMisleading: 'Hides the real action (selling one-third of SOL), leading beginners to press thinking nothing is sold or moved.',
  },
]);
