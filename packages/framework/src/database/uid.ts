import { randomInt } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * Public id for every record: 8 letters/digits (62^8 ≈ 218 trillion codes), e.g. "k7Qm2xPa".
 * The column is unique, so a clash (very rare) is caught by the database and the repository simply tries again.
 */
export function uid(length = 8): string {
  let value = "";
  for (let index = 0; index < length; index += 1) value += ALPHABET[randomInt(ALPHABET.length)];
  return value;
}
