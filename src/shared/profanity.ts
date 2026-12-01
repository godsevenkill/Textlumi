// Comprehensive Thai & English profanity filter with normalization
// Handles zero-width characters, inserted separators, and repeated letters.

const DEFAULT_THAI_BANNED: string[] = [
  'เหี้ย',
  'เชี่ย',
  'เหี้ยม',
  'ไอ้สัตว์',
  'อีสัตว์',
  'สัส',
  'ไอ้สัส',
  'ส้นตีน',
  'ควย',
  'เย็ด',
  'อีดอก',
  'ดอกทอง',
  'กระหรี่',
  'กะหรี่',
  'อีหี',
  'มึง',
  'กู',
  'พ่อง',
  'แม่ง',
  'ชิบหาย',
  'ฉิบหาย',
  'ระยำ',
  'จัญไร',
  'สถุล',
  'ตอแหล',
  'ไอ้เวร',
  'อีเวร',
  'ชาติหมา',
  'หน้าด้าน',
  'ปัญญาอ่อน',
  'ไอ้บ้า',
  'อีบ้า',
  'ไอ้โง่',
  'อีโง่',
  'ไอ้ควาย',
  'อีควาย',
  'เฮงซวย',
  'เสือก',
  'ถุย',
  'สวะ',
  'เดรัจฉาน',
  'ขี้ข้า',
  'ตูดหมึก',
  'หำ',
  'แตด',
];

// Short Thai tokens that need stricter boundaries so safe words aren't matched
const STRICT_THAI_EXACT_TOKENS: string[] = ['หี', 'ตีน'];

const DEFAULT_ENGLISH_BANNED: string[] = [
  'fuck',
  'fucker',
  'fucking',
  'motherfucker',
  'shit',
  'bullshit',
  'bitch',
  'asshole',
  'bastard',
  'dickhead',
  'pussy',
  'cunt',
  'slut',
  'whore',
  'faggot',
  'nigger',
  'stfu',
  'gtfo',
];

const STRICT_ENGLISH_WORD_BOUNDARY: string[] = [
  'ass',
  'dick',
  'cock',
  'wtf',
  'idiot',
  'moron',
  'dumbass',
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Removes zero-width characters so obfuscated text can be checked reliably
function stripZeroWidth(input: string): string {
  return input.replace(/[\u200B-\u200D\uFEFF]/g, '');
}

// Builds a flexible pattern allowing optional separators (., -, _, spaces) between characters
function buildFlexibleThaiPattern(word: string): RegExp {
  const chars = Array.from(word);
  const pattern = chars.map((ch) => `${escapeRegex(ch)}+`).join('[\\s._\\-*]*');
  return new RegExp(pattern, 'gi');
}

function buildFlexibleEnglishPattern(word: string): RegExp {
  const chars = Array.from(word);
  const leetMap: Record<string, string> = {
    a: '[a@4]',
    e: '[e3]',
    i: '[i1!]',
    o: '[o0]',
    s: '[s$5]',
    t: '[t7]',
  };
  const pattern = chars
    .map((ch) => {
      const lower = ch.toLowerCase();
      return `${leetMap[lower] ?? escapeRegex(lower)}+`;
    })
    .join('[\\s._\\-*]*');
  return new RegExp(pattern, 'gi');
}

export interface ProfanityResult {
  cleanedText: string;
  hasProfanity: boolean;
  matchedWords: string[];
}

export function checkAndFilterProfanity(
  rawText: string,
  customBannedWords: string[] = []
): ProfanityResult {
  let cleanedText = stripZeroWidth(rawText);
  const matchedWords = new Set<string>();

  // 1. Check Thai flexible phrases/words
  for (const word of DEFAULT_THAI_BANNED) {
    const regex = buildFlexibleThaiPattern(word);
    if (regex.test(cleanedText)) {
      matchedWords.add(word);
      cleanedText = cleanedText.replace(regex, (match) => '*'.repeat(Math.max(3, Math.min(match.length, 6))));
    }
  }

  // 2. Check strict Thai tokens only when surrounded by whitespace/punctuation or string edges
  for (const word of STRICT_THAI_EXACT_TOKENS) {
    const regex = new RegExp(`(^|[\\s.,!?()\\[\\]"'])(${escapeRegex(word)})(?=$|[\\s.,!?()\\[\\]"'])`, 'gi');
    if (regex.test(cleanedText)) {
      matchedWords.add(word);
      cleanedText = cleanedText.replace(regex, (_, prefix: string) => `${prefix}***`);
    }
  }

  // 3. Check English profanity
  for (const word of DEFAULT_ENGLISH_BANNED) {
    const regex = buildFlexibleEnglishPattern(word);
    if (regex.test(cleanedText)) {
      matchedWords.add(word);
      cleanedText = cleanedText.replace(regex, (match) => '*'.repeat(Math.max(3, Math.min(match.length, 6))));
    }
  }

  // 4. Check strict English boundary words
  for (const word of STRICT_ENGLISH_WORD_BOUNDARY) {
    const regex = new RegExp(`\\b${escapeRegex(word)}\\b`, 'gi');
    if (regex.test(cleanedText)) {
      matchedWords.add(word);
      cleanedText = cleanedText.replace(regex, '***');
    }
  }

  // 5. Check custom room banned words
  for (const rawCustom of customBannedWords) {
    const custom = rawCustom.trim();
    if (!custom) continue;
    const regex = new RegExp(escapeRegex(custom), 'gi');
    if (regex.test(cleanedText)) {
      matchedWords.add(custom);
      cleanedText = cleanedText.replace(regex, '***');
    }
  }

  return {
    cleanedText,
    hasProfanity: matchedWords.size > 0,
    matchedWords: Array.from(matchedWords),
  };
}
