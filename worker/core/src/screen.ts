// Screening of untrusted text by shape: handles, links, phone numbers, emails, look-alike letters, honorifics and
// Latin names. Copied on 6 Dec 2026 from uncommitted work in progress in the author's participation prototype
// (services/observer/src/screen.ts, never committed or reviewed there), without its organisation-specific summary
// rule. Comments use the shape rules (screening.ts); a model's output (10.7) will use all of them, run on the output
// itself, never on the model's report about it.
//
// It catches only what has a shape. A Persian name without an honorific looks like any other word; a person reads
// what is held.

export interface ScreenResult {
  ok: boolean;
  /** One entry per hit, as `kind: matched text`. Kinds: handle, link, phone, email, honorific, latin-name, homoglyph. */
  findings: string[];
}

// Zero-width characters and bidi controls can split a token so that a pattern misses it ("t​.me"). ZWNJ goes
// too: it only matters to the honorific rule, and there a joined word is the safer reading.
const INVISIBLE = /[­​-‏‪-‮⁠-⁩﻿]/g;
// Spelled-out dots and at-signs: "example [dot] org", "desk (at) example.org", "example dot org".
const SPELLED_DOT = /\s*[[(]\s*(?:dot|\.)\s*[\])]\s*/gi;
const SPELLED_AT = /\s*[[(]\s*at\s*[\])]\s*/gi;
const BARE_DOT = /([A-Za-z0-9-])\s+dot\s+(?=[A-Za-z]{2,})/gi;
// Defanged and spaced links: "hxxps://", "t me/", "t. me/", "telegram dot me".
const DEFANGED_SCHEME = /\bhxxp(s?):\/\//gi;
const SPACED_TME = /\bt\s*(?:\.|\s)\s*me\s*\//gi;
const SPELLED_TELEGRAM = /\btelegram\s*(?:\.|\s+dot\s+)\s*(me|dog)\b/gi;

/** Persian (۰-۹) and Arabic-Indic (٠-٩) digits to Latin ones, so that one pattern sees every phone number. */
const latinDigits = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[A-Za-z]{2,}/gu;
// After any letter but a Latin one: «کانال@name» is a handle; "desk@example.org" is an email, found first.
const HANDLE = /(?<![A-Za-z0-9_])@[A-Za-z0-9_]{3,}/gu;
// A username written without its @: a Latin word with an underscore in it ("test_org_x"). Persian prose has none.
const BARE_HANDLE = /(?<![A-Za-z0-9_@])[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]*[A-Za-z0-9]/gu;
const URL_SCHEME = /\b(?:https?|tg):\/\/\S+/giu;
const TELEGRAM_LINK = /\b(?:t\.me|telegram\.me|telegram\.dog)\/\S*/giu;
const WWW = /\bwww\.\S+/giu;
// A bare domain: letters or digits, a dot, a Latin top-level part of 2+ letters, not inside a longer Latin word.
const BARE_DOMAIN = /(?<![A-Za-z0-9@._-])[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}(?![A-Za-z0-9])(?:\/\S*)?/gu;
// Dates are not phone numbers: 1405/08/25, 2026-11-16, 1405.8.25.
const DATE = /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b|\b\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\b/g;
// 7 or more digits, with an optional + and up to three spaces, dashes, dots, brackets, slashes, bars or «،» between
// them. Not «٬» or ",": those split thousands in sums of money.
const PHONE = /\+?\d(?:[\s\-–—.()/|،]{0,3}\d){6,}/g;
const HONORIFICS = [
  "آقای", "آقا", "خانم", "دکتر", "مهندس", "سیده", "سید", "حاجی", "حاج", "جناب", "زنده‌یاد",
  "شهید", "استاد", "کاک", "ملا", "شیخ",
].map((h) => h.replace(INVISIBLE, ""));
// Words after an honorific that are not names: "دکتر و پرستار", "خانم از ...", "شهید شد", "استاد دانشگاه".
const NOT_A_NAME = new Set([
  "و", "یا", "از", "به", "در", "با", "که", "را", "تا", "برای", "هم", "نیز", "این", "آن", "یک", "ها", "های",
  "شد", "شدند", "شده", "شدن", "است", "بود", "بودند", "هستند", "دانشگاه",
]);
const HONORIFIC = new RegExp(`(?<![\\p{L}])(${HONORIFICS.join("|")})\\s+([\\p{L}]+)`, "gu");
// A token that mixes Latin with Cyrillic or Greek letters: "t.mе" or "@tеst" with a Cyrillic "е" looks like Latin to
// a reader and to nothing else here.
const TOKEN = /[\p{L}\p{N}_.@/:-]+/gu;
const LATIN = /\p{Script=Latin}/u;
const LOOKALIKE = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;
// Two capitalised Latin words in a row: "John Smith", "Free News".
const LATIN_NAME = /(?<![\p{L}])\p{Lu}[\p{Ll}'’]+(?:[ \t-]+\p{Lu}[\p{Ll}'’]+)+/gu;

/** Prepare text for matching: one form for each character, no invisible splitters, spelled dots and at-signs undone. */
function prepare(text: string): string {
  return latinDigits(text.normalize("NFKC").replace(INVISIBLE, ""))
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(SPELLED_AT, "@")
    .replace(SPELLED_DOT, ".")
    .replace(BARE_DOT, "$1.")
    .replace(DEFANGED_SCHEME, "http$1://")
    .replace(SPACED_TME, "t.me/")
    .replace(SPELLED_TELEGRAM, "telegram.$1");
}

/**
 * Check one text for what must not pass unread:
 *   handle      `@name`, also right after a Persian letter, or a Latin word with an underscore;
 *   link        a scheme (http, https, tg, and defanged hxxp), t.me (also "t me/", "t. me/", "t [.] me",
 *               "telegram dot me"), www., or a bare domain;
 *   phone       7+ digits (Latin, Persian or Arabic-Indic) with an optional + and spaces, dashes, dots, brackets,
 *               slashes, bars or «،» between them;
 *   email       also "desk [at] example [dot] org";
 *   honorific   آقای، خانم، دکتر، مهندس، سید، سیده، حاج، حاجی، جناب، زنده‌یاد، شهید، استاد، کاک، ملا، شیخ and the word after;
 *   homoglyph   a token mixing Latin with Cyrillic or Greek letters;
 *   latin-name  two capitalised Latin words in a row.
 * `ok` is false when anything is found.
 *
 * It cannot catch a Persian name written without an honorific, a single or lower-case Latin name, or a person
 * identified by role, place and age together; that is the moderator's reading.
 */
export function screenText(text: string): ScreenResult {
  const findings: string[] = [];
  const add = (kind: string, hit: string) => {
    const entry = `${kind}: ${hit.trim()}`;
    if (!findings.includes(entry)) findings.push(entry);
  };
  let t = prepare(text ?? "");

  for (const m of t.matchAll(EMAIL)) add("email", m[0]);
  t = t.replace(EMAIL, " ");
  for (const m of t.matchAll(HANDLE)) add("handle", m[0]);
  for (const m of t.replace(HANDLE, " ").matchAll(BARE_HANDLE)) add("handle", m[0]);
  for (const re of [URL_SCHEME, TELEGRAM_LINK, WWW]) {
    for (const m of t.matchAll(re)) add("link", m[0]);
    t = t.replace(re, " ");
  }
  for (const m of t.matchAll(BARE_DOMAIN)) add("link", m[0]);
  for (const m of t.replace(DATE, " ").matchAll(PHONE)) add("phone", m[0]);
  for (const m of t.matchAll(HONORIFIC)) {
    if (!NOT_A_NAME.has(m[2])) add("honorific", m[0]);
  }
  for (const m of t.matchAll(LATIN_NAME)) add("latin-name", m[0]);
  for (const m of prepare(text ?? "").matchAll(TOKEN)) {
    if (LATIN.test(m[0]) && LOOKALIKE.test(m[0])) add("homoglyph", m[0]);
  }

  return { ok: findings.length === 0, findings };
}
