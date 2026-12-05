/**
 * Turns what a person typed or said into the fields a quest needs.
 *
 * Spoken asks arrive with filler ("um, so, like"), no reward, or a time buried in the sentence.
 * This reads those without a model, so the first screen never waits on one, and a run never
 * invents a reward the person did not state: no reward means the demo default, said out loud on the screen.
 */

export interface ParsedAsk {
  /** The ask without filler or the money clause. Never empty: it falls back to the raw text. */
  text: string;
  /** A time phrase found in the ask, or null. */
  time: string | null;
  /** The stated reward in cents, or null when none was stated. */
  reward_cents: number | null;
  /** A capitalised place after "in/near/around", or null. */
  place: string | null;
  /** True when the raw text carried filler or a spoken number, so it was probably dictated. */
  spoken: boolean;
}

export const defaultPlace = "Toronto";
export const defaultTime = "this week";
export const defaultRewardCents = 2000;
/** A reward above this is ignored as a mis-hearing ("two thousand" for "twenty"). */
export const maxRewardCents = 100_000;

const ones: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const tens: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** "twenty five", "a hundred and fifty", "two hundred" -> number. Null when the words are not a number. */
export function wordsToNumber(words: string): number | null {
  const parts = words
    .toLowerCase()
    .replace(/-/g, " ")
    .split(/\s+/)
    .filter((part) => part && part !== "and");
  if (parts.length === 0) return null;
  let total = 0;
  let current = 0;
  let seen = false;
  for (const part of parts) {
    if (part === "a" && !seen) continue;
    if (part in ones) current += ones[part];
    else if (part in tens) current += tens[part];
    else if (part === "hundred") current = (current || 1) * 100;
    else return null;
    seen = true;
  }
  total += current;
  return seen ? total : null;
}

const numberWord = "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety|hundred)";
const spokenNumber = `(?:a\\s+)?${numberWord}(?:[\\s-]+(?:and\\s+)?${numberWord})*`;
const unit = "(?:dollars?|bucks?|cad|canadian(?:\\s+dollars?)?|usd|loonies|loonie)";
const lead = "(?:(?:i(?:'|’)?ll|i\\s+will|i\\s+can|i\\s+could|we(?:'|’)?ll)\\s+(?:pay|offer|give|tip|send)(?:\\s+(?:them|him|her|you|whoever))?|(?:pay(?:ing)?|offer(?:ing)?|tip(?:ping)?)(?:\\s+(?:them|him|her|you|whoever))?|(?:a\\s+)?(?:reward|bounty|tip|budget|payment)(?:\\s+of)?|(?:for|with)(?:\\s+a)?)";

const payLead = "(?:(?:i(?:'|’)?ll|i\\s+will|we(?:'|’)?ll)\\s+)?(?:pay(?:ing)?(?:\\s+(?:them|him|her|you|whoever))?|offer(?:ing)?|(?:a\\s+)?(?:reward|bounty|budget)(?:\\s+of)?)";

interface Money {
  cents: number;
  start: number;
  end: number;
}

function findMoney(text: string): Money | null {
  const patterns: { re: RegExp; read: (match: RegExpMatchArray) => number | null }[] = [
    // $25, $25.50, $ 25
    { re: new RegExp(`(?:${lead}\\s+)?\\$\\s?(\\d{1,5}(?:\\.\\d{1,2})?)(?:\\s*${unit})?`, "i"), read: (m) => Number(m[1]) },
    // 25 dollars, 25.5 bucks, 25 CAD
    { re: new RegExp(`(?:${lead}\\s+)?(\\d{1,5}(?:\\.\\d{1,2})?)\\s*${unit}\\b`, "i"), read: (m) => Number(m[1]) },
    // twenty five dollars
    { re: new RegExp(`(?:${lead}\\s+)?(${spokenNumber})\\s+${unit}\\b`, "i"), read: (m) => wordsToNumber(m[1]) },
    // "pay 30", "reward of 30", "pay them fifty": no unit, so only a pay word before it makes it money
    { re: new RegExp(`${payLead}\\s+\\$?(\\d{1,5}(?:\\.\\d{1,2})?)\\b`, "i"), read: (m) => Number(m[1]) },
    { re: new RegExp(`${payLead}\\s+(${spokenNumber})\\b`, "i"), read: (m) => wordsToNumber(m[1]) },
  ];
  for (const { re, read } of patterns) {
    const match = text.match(re);
    if (!match || match.index === undefined) continue;
    const major = read(match);
    if (major === null || !Number.isFinite(major) || major <= 0) continue;
    const cents = Math.round(major * 100);
    if (cents > maxRewardCents) continue;
    return { cents, start: match.index, end: match.index + match[0].length };
  }
  return null;
}

const day = "(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)";
const fullDay = "(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
const part = "(?:morning|afternoon|evening|night)";
const clock = "(?:at\\s+)?\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)";
const timePatterns: RegExp[] = [
  new RegExp(`\\b(?:by|before|after)\\s+(?:${day}|${clock}|end\\s+of\\s+(?:the\\s+)?(?:day|week)|noon|tomorrow)`, "i"),
  new RegExp(`\\b(?:this|next|on)\\s+${day}(?:\\s+${part})?(?:\\s+${clock})?`, "i"),
  new RegExp(`\\b${fullDay}(?:\\s+${part})?(?:\\s+${clock})?\\b`, "i"),
  new RegExp(`\\b(?:today|tonight|tomorrow)(?:\\s+${part})?(?:\\s+${clock})?`, "i"),
  new RegExp(`\\bthis\\s+(?:week|weekend|morning|afternoon|evening)\\b`, "i"),
  new RegExp(`\\bnext\\s+(?:week|weekend|month)\\b`, "i"),
  new RegExp(`\\bin\\s+(?:an?|\\d{1,2}|${numberWord})\\s+(?:hours?|days?|weeks?)\\b`, "i"),
  new RegExp(`\\b${clock}`, "i"),
  /\b(?:asap|as soon as possible|right now|right away|urgent(?:ly)?)\b/i,
];

function findTime(text: string): string | null {
  for (const re of timePatterns) {
    const match = text.match(re);
    if (match) return match[0].trim().replace(/^on\s+/i, "").replace(/\s+/g, " ").toLowerCase().replace(/\ba\.?m\.?$/, "am").replace(/\bp\.?m\.?$/, "pm");
  }
  return null;
}

const fillerWords = /\b(?:u+m+|u+h+|e+r+m*|h+m+|a+h+|mm+)\b[,.]?\s*/gi;
const fillerPhrases = /\b(?:you know|i mean|kind of|sort of|basically|literally|actually)\b[,.]?\s*/gi;
const openers = /^(?:(?:so|okay|ok|alright|all right|well|yeah|yes|hey|hi|hello|right|anyway)\b[\s,.!-]*)+/i;
const polite = /^(?:(?:please|can you|could you|would you|will you|i was wondering if you could|i was wondering if|i(?:'|’)?d like you to|help me|go ahead and)\b[\s,.!-]*)+/i;
const closers = /[\s,.!-]*(?:please|thanks|thank you|thanks a lot|cheers)[\s,.!]*$/i;

function cleanText(raw: string): string {
  let text = raw.replace(/\s+/g, " ").trim();
  text = text.replace(fillerWords, "").replace(fillerPhrases, "");
  text = text.replace(openers, "").replace(polite, "").replace(closers, "");
  // A repeated word is how speech recognition writes a stumble: "I I need", "an an intro".
  text = text.replace(/\b(\w+)(\s+\1\b)+/gi, "$1");
  // "like" as a pause: leading, or between commas.
  text = text.replace(/,\s*like,\s*/gi, " ").replace(/^like,\s*/i, "").replace(/\s{2,}/g, " ");
  text = text.replace(/\s+([,.!?])/g, "$1").replace(/^[\s,.!-]+|[\s,-]+$/g, "");
  if (!text) return "";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function findPlace(text: string): string | null {
  // Only a capitalised name counts. Dictated lowercase text keeps the default place instead of guessing.
  const match = text.match(/\b(?:in|near|around)\s+(?:downtown\s+)?([A-Z][\w'’-]+(?:\s+[A-Z][\w'’-]+){0,2})/);
  if (!match) return null;
  const notPlace = new RegExp(`^(?:${fullDay}|today|tonight|tomorrow|I|The|A|An|My|This|That|Next|Person)$`, "i");
  const words = match[1].split(" ");
  while (words.length > 0 && notPlace.test(words[words.length - 1])) words.pop();
  if (words.length === 0 || notPlace.test(words[0])) return null;
  return words.join(" ");
}

export function parseAsk(raw: string): ParsedAsk {
  const original = raw.replace(/\s+/g, " ").trim();
  const money = findMoney(original);
  const withoutMoney = money ? `${original.slice(0, money.start)} ${original.slice(money.end)}` : original;
  const cleaned = cleanText(withoutMoney).replace(/[\s,;]*(?:and|but|so)\s*[.!?]*$/i, "").replace(/[\s,;]+$/g, "");
  const text = cleaned || cleanText(original) || original;
  const spoken =
    new RegExp(fillerWords.source, "i").test(original) ||
    openers.test(original) ||
    new RegExp(`\\b${spokenNumber}\\s+${unit}\\b`, "i").test(original);
  return {
    text,
    time: findTime(original),
    reward_cents: money?.cents ?? null,
    place: findPlace(original),
    spoken,
  };
}
