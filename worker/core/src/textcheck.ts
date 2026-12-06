// Mechanical checks on text: the warnings shown before posting, and the normal form used to find duplicates.
// Copied from the author's participation prototype (edge/src/textcheck.ts, commit cbec931); the transcript measures
// are left out. Whatever is caught, the writer decides.

const DIGIT = "[0-9۰-۹٠-٩]";
const PATTERNS: [string, RegExp][] = [
  // Phone numbers, plates, card and ID numbers: six or more digits, with or without separators.
  ["number", new RegExp(`${DIGIT}(?:[\\s\\-./]?${DIGIT}){5,}`, "u")],
  ["email", /[\p{L}\p{N}_.+-]+@[\p{L}\p{N}_-]+\.[\p{L}\p{N}_.-]+/u],
  ["handle", /(?<![\p{L}\p{N}_@])@[A-Za-z][A-Za-z0-9_]{3,}/u],
  ["link", /(?:https?:\/\/|www\.|t\.me\/)\S+/iu],
];

export function warnings(text: string): string[] {
  return PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

// The same word spelt with Arabic or Persian letters, with or without a ZWNJ or diacritics, counts as the same word.
const LETTERS: Record<string, string> = { "ي": "ی", "ى": "ی", "ك": "ک", "ة": "ه", "ۀ": "ه", "أ": "ا", "إ": "ا", "ٱ": "ا" };
const DIGITS = "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩";
const ZWNJ = "‌";

export function normalise(text: string): string {
  let s = text.normalize("NFKC");
  s = Array.from(s, (ch) => {
    if (LETTERS[ch]) return LETTERS[ch];
    const d = DIGITS.indexOf(ch);
    return d >= 0 ? String(d % 10) : ch;
  }).join("").toLowerCase();
  s = s.replaceAll(ZWNJ, " ").replaceAll("ـ", "");
  s = s.replace(/\p{Mn}/gu, "");
  s = s.replace(/[^\p{L}\p{N}\s]/gu, " ");
  return s.split(/\s+/).filter(Boolean).join(" ");
}
