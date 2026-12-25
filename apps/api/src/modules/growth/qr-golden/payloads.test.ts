import { createHash } from "node:crypto";

/**
 * Deterministic payload corpus for the QR adoption golden test (W392). Synthetic shapes only: the hosts are fictional test hosts,
 * the codes and tokens come from a seeded generator. Shapes mirror what the product feeds the encoder:
 *  - short links `<origin>/q/<CODE8>` and tracked page links (`provider-links/link-urls.ts`)
 *  - verification URLs `<web base>/rx/<token>` and `<web base>/lab-order/<token>` (random url-safe tokens, `rx-print.ts`, `lab-order-pdf.ts`)
 *  - receipt links, digit-only and upper-case-only texts (numeric and alphanumeric segments), query strings, percent-encoded Arabic slugs
 */
const ALNUM32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const URLSAFE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

export function goldenPayloads(): string[] {
  const rnd = lcg(392);
  const pick = (alphabet: string, n: number) => Array.from({ length: n }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join("");
  const bases = ["https://kiorly.test", "https://app.kiorly.test", "http://localhost:5173", "https://clinic.example.test/b", "https://kiorly.link"];
  const out: string[] = [];
  for (const b of bases) {
    const origin = b.replace(/\/b$/, "");
    for (let i = 0; i < 6; i += 1) out.push(`${origin}/q/${pick(ALNUM32, 8)}`);
    out.push(`${b}/dr-example`, `${b}/${encodeURIComponent("عيادة-النور")}`, `${b}/dr-example?s=${pick(ALNUM32, 8)}`);
  }
  for (let i = 0; i < 8; i += 1) out.push(`https://app.kiorly.test/rx/${pick(URLSAFE, 43)}`);
  for (let i = 0; i < 8; i += 1) out.push(`https://app.kiorly.test/lab-order/${pick(URLSAFE, 43)}`);
  for (let i = 0; i < 4; i += 1) out.push(`http://localhost:5173/lab-order/${pick(URLSAFE, 32)}`);
  for (let i = 0; i < 4; i += 1) out.push(`https://app.kiorly.test/passport/receipt/${pick(ALNUM32, 20)}?lang=ar`);
  out.push("https://x.test/v/abc", "https://kiorly.test/q/12345678", "https://kiorly.test/q/ABCDEFGH", "https://kiorly.test/q/7K3M9QXA");
  // segmentation-sensitive shapes: digits only, upper-case alphanumeric only, long digit runs inside a URL, short and long texts
  out.push("1234567890", "0123456789".repeat(8), "KIORLY-12345 $%*+-./:", "HTTPS://KIORLY.TEST/Q/ABCDEFGH", "https://kiorly.test/" + "9".repeat(40), "A".repeat(120), "z".repeat(250));
  for (let i = 0; i < 40; i += 1) out.push(`https://kiorly.test/${pick(URLSAFE, 12 + Math.floor(rnd() * 120))}`);
  return out;
}

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
