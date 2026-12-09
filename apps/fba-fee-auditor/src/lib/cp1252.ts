// Windows-1252's 0x80–0x9F, which Latin-1 decoding leaves as control characters.
const CP1252 =
  "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ";

/**
 * Amazon writes US listing names in Windows-1252. A gateway that decoded them
 * as Latin-1 leaves curly quotes, dashes and ™ as invisible control characters;
 * map them back. Harmless on text that was decoded correctly.
 */
export function fixCp1252(s: string | undefined | null): string {
  return (s ?? "").replace(/[\u0080-\u009F]/g, (c) => CP1252[c.charCodeAt(0) - 0x80]);
}
