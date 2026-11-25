import { stateNamesByCode } from "@/src/lib/indian-states";

const characters = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export const gstinPattern = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;

export function normalizeGstin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  return normalized ? normalized : null;
}

export function gstinChecksum(body14: string): string {
  if (body14.length !== 14) return "";
  let sum = 0;
  for (let index = 0; index < body14.length; index += 1) {
    const character = characters.indexOf(body14[index]);
    if (character < 0) return "";
    let value = character;
    if (index % 2 === 1) {
      value *= 2;
      if (value > 35) value -= 35;
    }
    sum += Math.floor(value / 36) + (value % 36);
  }
  return characters[(36 - (sum % 36)) % 36];
}

export function isValidGstin(value: unknown): boolean {
  const gstin = normalizeGstin(value);
  if (!gstin || !gstinPattern.test(gstin)) return false;
  if (!stateNamesByCode.has(gstin.slice(0, 2))) return false;
  return gstinChecksum(gstin.slice(0, 14)) === gstin.slice(14);
}
