import { createHash, randomBytes } from "node:crypto";
import type { Currency } from "@/db/schema";
import { isDate, parseMoney, today } from "./format";

/** Token del atajo: se muestra una sola vez y en la base queda solo su hash. */
export function newCaptureToken() {
  const token = `ns_${randomBytes(24).toString("base64url")}`;
  return { token, hash: hashCaptureToken(token) };
}

export const hashCaptureToken = (token: string) => createHash("sha256").update(token).digest("base64url");

export type ParsedReceipt = {
  amount: number | null;
  currency: Currency;
  date: string | null;
  description: string | null;
};

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

// "$ 4.500,00", "$4.500", "US$ 25,50", "USD 25.50"
const MONEY = /(US\$|U\$S|USD|\$)\s?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i;
const AMOUNT_HINT = /(total|monto|importe|pagaste|transferiste|enviaste|pago de|pagado)/i;
// Después de estos verbos con el monto, el renglón siguiente suele ser el destinatario.
const PAID_VERB = /(pagaste|transferiste|enviaste)/i;
const PAYEE_LABEL = /^(para|destinatario|destino|comercio|beneficiario|a|le pagaste a|pagaste a|transferiste a|enviaste a)\s*:?\s*$/i;
const PAYEE_INLINE =
  /(?:le pagaste|pagaste|transferiste|enviaste|pago)(?:\s+(?:US\$|U\$S|USD|\$)\s?[\d.,]+)?\s+a\s+(.+)/i;
const PAYEE_PREFIX = /^(?:para|destinatario|destino|comercio|beneficiario)\s*:\s*(.+)/i;
// Renglones que nunca son el destinatario: datos del comprobante en sí.
const NOT_A_PAYEE =
  /(comprobante|operaci[oó]n|n[uú]mero|cuit|cuil|cvu|cbu|alias|fecha|hora|\$|\d{6,}|banco|cuenta|mercado pago|galicia|compartir|descargar|listo|aprobad)/i;

function readAmount(lines: string[]) {
  const withHint = lines.findIndex((line) => AMOUNT_HINT.test(line) && MONEY.test(line));
  const hinted = withHint >= 0 ? withHint : lines.findIndex((line, i) => AMOUNT_HINT.test(line) && MONEY.test(lines[i + 1] ?? ""));
  const line = withHint >= 0 ? lines[withHint] : hinted >= 0 ? lines[hinted + 1] : lines.find((l) => MONEY.test(l));
  const match = line?.match(MONEY);
  if (!match) return { amount: null, currency: "ARS" as Currency };
  const amount = parseMoney(match[2]);
  return { amount: amount && amount > 0 ? amount : null, currency: (match[1] === "$" ? "ARS" : "USD") as Currency };
}

function readDate(text: string) {
  const numeric = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/);
  if (numeric) {
    const year = numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3];
    const date = `${year}-${numeric[2].padStart(2, "0")}-${numeric[1].padStart(2, "0")}`;
    if (isDate(date)) return date;
  }
  const written = text.toLowerCase().match(/\b(\d{1,2})\s+(?:de\s+)?([a-zá]{3,})\.?(?:\s+(?:de\s+)?(\d{4}))?/);
  if (written) {
    const month = MONTHS.indexOf(written[2].slice(0, 3));
    if (month >= 0) {
      const year = written[3] ?? today().slice(0, 4);
      const date = `${year}-${String(month + 1).padStart(2, "0")}-${written[1].padStart(2, "0")}`;
      if (isDate(date)) return date;
    }
  }
  return null;
}

const clean = (value: string) =>
  value
    .replace(/\s+/g, " ")
    .replace(/[.:,\s]+$/, "")
    .trim()
    .slice(0, 80);

function readPayee(lines: string[]) {
  for (const [i, line] of lines.entries()) {
    const inline = line.match(PAYEE_INLINE) ?? line.match(PAYEE_PREFIX);
    if (inline && !NOT_A_PAYEE.test(inline[1])) return clean(inline[1]);
    // "Pagaste $ 4.500" o "Transferiste $ 5", y en el renglón siguiente el destinatario,
    // con o sin "a" adelante ("a Café Martínez", "Hector Pablo Daniel Alvarez").
    if (PAID_VERB.test(line) && MONEY.test(line) && lines[i + 1]) {
      const next = lines[i + 1].replace(/^a\s+/i, "");
      if (!NOT_A_PAYEE.test(next) && /\p{L}{2}/u.test(next)) return clean(next);
    }
  }
  const label = lines.findIndex((line) => PAYEE_LABEL.test(line));
  if (label >= 0) {
    const next = lines.slice(label + 1).find((line) => line && !NOT_A_PAYEE.test(line));
    if (next) return clean(next);
  }
  return null;
}

/**
 * Lee lo que se pueda de un comprobante (texto sacado de una captura en el iPhone).
 * Es a propósito permisivo: lo que no encuentra queda vacío y se completa al confirmar.
 */
export function parseReceipt(text: string): ParsedReceipt {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return { ...readAmount(lines), date: readDate(text), description: readPayee(lines) };
}
