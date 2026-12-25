import { canonicalLocale, LOCALE_TAGS, DEFAULT_LOCALE, intlTagFor, type LocaleCode } from './locale-tags.js';

export { DEFAULT_LOCALE, intlTagFor, type LocaleCode };

export interface LocaleDescriptor {
  readonly code: LocaleCode;
  readonly englishName: string;
  readonly nativeName: string;
  readonly rtl: boolean;
  readonly intlTag: string;
}

const names = {
  en: { englishName: 'English', nativeName: 'English', rtl: false },
  es: { englishName: 'Spanish', nativeName: 'español', rtl: false },
  'pt-BR': { englishName: 'Brazilian Portuguese', nativeName: 'português (Brasil)', rtl: false },
  fr: { englishName: 'French', nativeName: 'français', rtl: false },
  de: { englishName: 'German', nativeName: 'Deutsch', rtl: false },
  it: { englishName: 'Italian', nativeName: 'italiano', rtl: false },
  nl: { englishName: 'Dutch', nativeName: 'Nederlands', rtl: false },
  pl: { englishName: 'Polish', nativeName: 'polski', rtl: false },
  ru: { englishName: 'Russian', nativeName: 'русский', rtl: false },
  uk: { englishName: 'Ukrainian', nativeName: 'українська', rtl: false },
  tr: { englishName: 'Turkish', nativeName: 'Türkçe', rtl: false },
  ar: { englishName: 'Arabic', nativeName: 'العربية', rtl: true },
  he: { englishName: 'Hebrew', nativeName: 'עברית', rtl: true },
  fa: { englishName: 'Persian', nativeName: 'فارسی', rtl: true },
  ur: { englishName: 'Urdu', nativeName: 'اردو', rtl: true },
  hi: { englishName: 'Hindi', nativeName: 'हिन्दी', rtl: false },
  bn: { englishName: 'Bangla', nativeName: 'বাংলা', rtl: false },
  id: { englishName: 'Indonesian', nativeName: 'Indonesia', rtl: false },
  ms: { englishName: 'Malay', nativeName: 'Melayu', rtl: false },
  th: { englishName: 'Thai', nativeName: 'ไทย', rtl: false },
  vi: { englishName: 'Vietnamese', nativeName: 'Tiếng Việt', rtl: false },
  ja: { englishName: 'Japanese', nativeName: '日本語', rtl: false },
  ko: { englishName: 'Korean', nativeName: '한국어', rtl: false },
  'zh-Hans': { englishName: 'Simplified Chinese', nativeName: '简体中文', rtl: false },
  'zh-Hant': { englishName: 'Traditional Chinese', nativeName: '繁體中文', rtl: false },
  fil: { englishName: 'Filipino', nativeName: 'Filipino', rtl: false },
  sw: { englishName: 'Swahili', nativeName: 'Kiswahili', rtl: false },
  ha: { englishName: 'Hausa', nativeName: 'Hausa', rtl: false },
  af: { englishName: 'Afrikaans', nativeName: 'Afrikaans', rtl: false },
  am: { englishName: 'Amharic', nativeName: 'አማርኛ', rtl: false },
  as: { englishName: 'Assamese', nativeName: 'অসমীয়া', rtl: false },
  az: { englishName: 'Azerbaijani', nativeName: 'azərbaycan', rtl: false },
  be: { englishName: 'Belarusian', nativeName: 'беларуская', rtl: false },
  bg: { englishName: 'Bulgarian', nativeName: 'български', rtl: false },
  bm: { englishName: 'Bambara', nativeName: 'bamanakan', rtl: false },
  bo: { englishName: 'Tibetan', nativeName: 'བོད་སྐད་', rtl: false },
  br: { englishName: 'Breton', nativeName: 'brezhoneg', rtl: false },
  bs: { englishName: 'Bosnian', nativeName: 'bosanski', rtl: false },
  ca: { englishName: 'Catalan', nativeName: 'català', rtl: false },
  ce: { englishName: 'Chechen', nativeName: 'нохчийн', rtl: false },
  cs: { englishName: 'Czech', nativeName: 'čeština', rtl: false },
  cy: { englishName: 'Welsh', nativeName: 'Cymraeg', rtl: false },
  da: { englishName: 'Danish', nativeName: 'dansk', rtl: false },
  dz: { englishName: 'Dzongkha', nativeName: 'རྫོང་ཁ', rtl: false },
  ee: { englishName: 'Ewe', nativeName: 'eʋegbe', rtl: false },
  el: { englishName: 'Greek', nativeName: 'Ελληνικά', rtl: false },
  eo: { englishName: 'Esperanto', nativeName: 'Esperanto', rtl: false },
  et: { englishName: 'Estonian', nativeName: 'eesti', rtl: false },
  eu: { englishName: 'Basque', nativeName: 'euskara', rtl: false },
  ff: { englishName: 'Fula', nativeName: 'Pulaar', rtl: false },
  fi: { englishName: 'Finnish', nativeName: 'suomi', rtl: false },
  fo: { englishName: 'Faroese', nativeName: 'føroyskt', rtl: false },
  fy: { englishName: 'Western Frisian', nativeName: 'Frysk', rtl: false },
  ga: { englishName: 'Irish', nativeName: 'Gaeilge', rtl: false },
  gd: { englishName: 'Scottish Gaelic', nativeName: 'Gàidhlig', rtl: false },
  gl: { englishName: 'Galician', nativeName: 'galego', rtl: false },
  gu: { englishName: 'Gujarati', nativeName: 'ગુજરાતી', rtl: false },
  gv: { englishName: 'Manx', nativeName: 'Gaelg', rtl: false },
  hr: { englishName: 'Croatian', nativeName: 'hrvatski', rtl: false },
  hu: { englishName: 'Hungarian', nativeName: 'magyar', rtl: false },
  hy: { englishName: 'Armenian', nativeName: 'հայերեն', rtl: false },
  ia: { englishName: 'Interlingua', nativeName: 'interlingua', rtl: false },
  ig: { englishName: 'Igbo', nativeName: 'Igbo', rtl: false },
  is: { englishName: 'Icelandic', nativeName: 'íslenska', rtl: false },
  jv: { englishName: 'Javanese', nativeName: 'Jawa', rtl: false },
  ka: { englishName: 'Georgian', nativeName: 'ქართული', rtl: false },
  ki: { englishName: 'Kikuyu', nativeName: 'Gikuyu', rtl: false },
  kk: { englishName: 'Kazakh', nativeName: 'қазақ тілі', rtl: false },
  km: { englishName: 'Khmer', nativeName: 'ខ្មែរ', rtl: false },
  kn: { englishName: 'Kannada', nativeName: 'ಕನ್ನಡ', rtl: false },
  ks: { englishName: 'Kashmiri', nativeName: 'کٲشُر', rtl: true },
  ku: { englishName: 'Kurdish', nativeName: 'kurdî (kurmancî)', rtl: false },
  kw: { englishName: 'Cornish', nativeName: 'kernewek', rtl: false },
  ky: { englishName: 'Kyrgyz', nativeName: 'кыргызча', rtl: false },
  lb: { englishName: 'Luxembourgish', nativeName: 'Lëtzebuergesch', rtl: false },
  lg: { englishName: 'Ganda', nativeName: 'Luganda', rtl: false },
  ln: { englishName: 'Lingala', nativeName: 'lingála', rtl: false },
  lo: { englishName: 'Lao', nativeName: 'ລາວ', rtl: false },
  lt: { englishName: 'Lithuanian', nativeName: 'lietuvių', rtl: false },
  lu: { englishName: 'Luba-Katanga', nativeName: 'Tshiluba', rtl: false },
  lv: { englishName: 'Latvian', nativeName: 'latviešu', rtl: false },
  mg: { englishName: 'Malagasy', nativeName: 'Malagasy', rtl: false },
  mi: { englishName: 'Māori', nativeName: 'Māori', rtl: false },
  mk: { englishName: 'Macedonian', nativeName: 'македонски', rtl: false },
  ml: { englishName: 'Malayalam', nativeName: 'മലയാളം', rtl: false },
  mn: { englishName: 'Mongolian', nativeName: 'монгол', rtl: false },
  mr: { englishName: 'Marathi', nativeName: 'मराठी', rtl: false },
  mt: { englishName: 'Maltese', nativeName: 'Malti', rtl: false },
  my: { englishName: 'Burmese', nativeName: 'မြန်မာ', rtl: false },
  nb: { englishName: 'Norwegian Bokmål', nativeName: 'norsk bokmål', rtl: false },
  nd: { englishName: 'North Ndebele', nativeName: 'isiNdebele', rtl: false },
  ne: { englishName: 'Nepali', nativeName: 'नेपाली', rtl: false },
  nn: { englishName: 'Norwegian Nynorsk', nativeName: 'norsk nynorsk', rtl: false },
  om: { englishName: 'Oromo', nativeName: 'Oromoo', rtl: false },
  or: { englishName: 'Odia', nativeName: 'ଓଡ଼ିଆ', rtl: false },
  os: { englishName: 'Ossetic', nativeName: 'ирон', rtl: false },
  pa: { englishName: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', rtl: false },
  ps: { englishName: 'Pashto', nativeName: 'پښتو', rtl: true },
  qu: { englishName: 'Quechua', nativeName: 'Runasimi', rtl: false },
  rm: { englishName: 'Romansh', nativeName: 'rumantsch', rtl: false },
  rn: { englishName: 'Rundi', nativeName: 'Ikirundi', rtl: false },
  ro: { englishName: 'Romanian', nativeName: 'română', rtl: false },
  rw: { englishName: 'Kinyarwanda', nativeName: 'Ikinyarwanda', rtl: false },
  se: { englishName: 'Northern Sami', nativeName: 'davvisámegiella', rtl: false },
  sg: { englishName: 'Sango', nativeName: 'Sängö', rtl: false },
  si: { englishName: 'Sinhala', nativeName: 'සිංහල', rtl: false },
  sk: { englishName: 'Slovak', nativeName: 'slovenčina', rtl: false },
  sl: { englishName: 'Slovenian', nativeName: 'slovenščina', rtl: false },
  sn: { englishName: 'Shona', nativeName: 'chiShona', rtl: false },
  so: { englishName: 'Somali', nativeName: 'Soomaali', rtl: false },
  sq: { englishName: 'Albanian', nativeName: 'shqip', rtl: false },
  sr: { englishName: 'Serbian', nativeName: 'српски', rtl: false },
  sv: { englishName: 'Swedish', nativeName: 'svenska', rtl: false },
  ta: { englishName: 'Tamil', nativeName: 'தமிழ்', rtl: false },
  te: { englishName: 'Telugu', nativeName: 'తెలుగు', rtl: false },
  tg: { englishName: 'Tajik', nativeName: 'тоҷикӣ', rtl: false },
  ti: { englishName: 'Tigrinya', nativeName: 'ትግርኛ', rtl: false },
  tk: { englishName: 'Turkmen', nativeName: 'türkmen dili', rtl: false },
  to: { englishName: 'Tongan', nativeName: 'lea fakatonga', rtl: false },
  tt: { englishName: 'Tatar', nativeName: 'татар', rtl: false },
  ug: { englishName: 'Uyghur', nativeName: 'ئۇيغۇرچە', rtl: true },
  uz: { englishName: 'Uzbek', nativeName: 'o‘zbek', rtl: false },
  wo: { englishName: 'Wolof', nativeName: 'Wolof', rtl: false },
  xh: { englishName: 'Xhosa', nativeName: 'IsiXhosa', rtl: false },
  yi: { englishName: 'Yiddish', nativeName: 'ייִדיש', rtl: true },
  yo: { englishName: 'Yoruba', nativeName: 'Èdè Yorùbá', rtl: false },
  zu: { englishName: 'Zulu', nativeName: 'isiZulu', rtl: false },
  sd: { englishName: 'Sindhi', nativeName: 'سنڌي', rtl: true },
  ak: { englishName: 'Akan', nativeName: 'Akan', rtl: false },
} as const satisfies Record<LocaleCode, Pick<LocaleDescriptor, 'englishName' | 'nativeName' | 'rtl'>>;

export const SUPPORTED_LOCALES: readonly LocaleDescriptor[] = LOCALE_TAGS.map(({ code, intlTag }) => ({ code, ...names[code], intlTag }));

export type Direction = 'ltr' | 'rtl';

const BY_CODE = new Map<string, LocaleDescriptor>(SUPPORTED_LOCALES.map((l) => [l.code, l]));

export function locale(code: string): LocaleDescriptor | undefined {
  const found = canonicalLocale(code);
  return found === undefined ? undefined : BY_CODE.get(found);
}

export function isSupportedLocale(code: string): code is LocaleCode {
  return locale(code) !== undefined;
}

export function isRtl(code: string): boolean {
  return locale(code)?.rtl ?? false;
}

export function dir(code: string): Direction {
  return isRtl(code) ? 'rtl' : 'ltr';
}

export function rtlLocales(): readonly LocaleDescriptor[] {
  return SUPPORTED_LOCALES.filter((l) => l.rtl);
}

export function negotiateLocale(requested: readonly string[], fallback: LocaleCode = DEFAULT_LOCALE): LocaleCode {
  for (const raw of requested) {
    const tag = raw.split(';')[0]?.trim();
    if (!tag) continue;

    const exact = locale(tag);
    if (exact) return exact.code;

    const primary = tag.split('-')[0]?.toLowerCase();
    if (!primary) continue;

    const byPrimary = locale(primary) ?? SUPPORTED_LOCALES.find((l) => l.code.toLowerCase().split('-')[0] === primary);
    if (byPrimary) return byPrimary.code;
  }
  return fallback;
}

export function parseAcceptLanguage(header: string): string[] {
  return header
    .split(',')
    .map((part) => {
      const [tag = '', ...params] = part.split(';').map((s) => s.trim());
      const q = params.find((p) => p.startsWith('q='));
      const quality = q ? Number.parseFloat(q.slice(2)) : 1;
      return { tag, quality: Number.isFinite(quality) ? quality : 0 };
    })
    .filter((entry) => entry.tag.length > 0 && entry.quality > 0)
    .sort((a, b) => b.quality - a.quality)
    .map((entry) => entry.tag);
}
