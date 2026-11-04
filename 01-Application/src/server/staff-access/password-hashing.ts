import "server-only";
import { randomBytes } from "node:crypto";
import * as argon2 from "argon2";
import { AccessError } from "./access-error";

export const PASSWORD_PROFILE = Object.freeze({
  type: argon2.argon2id, memoryCost: 65_536, timeCost: 3,
  parallelism: 1, hashLength: 32, version: 0x13,
});
export const PASSWORD_MIN_CODE_POINTS = 15;
export const PASSWORD_MAX_CODE_POINTS = 128;
export const PASSWORD_MAX_BYTES = 1_024;
const weakPasswords = new Set(["passwordpassword", "123456789012345", "1234567890123456", "qwertyuiopasdfgh", "correct horse battery staple"]);
const unpairedSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;

export function isPasswordInput(value: unknown): value is string {
  return typeof value === "string" && Buffer.byteLength(value, "utf8") <= PASSWORD_MAX_BYTES
    && Array.from(value).length <= PASSWORD_MAX_CODE_POINTS && !unpairedSurrogate.test(value);
}
export function validateNewPassword(value: unknown): asserts value is string {
  if (!isPasswordInput(value) || Array.from(value).length < PASSWORD_MIN_CODE_POINTS
    || /^\s+$/u.test(value) || new Set(Array.from(value)).size === 1
    || weakPasswords.has(value.toLocaleLowerCase("en-US"))) throw new AccessError("INVALID_INPUT");
}
export async function hashPassword(password: string): Promise<string> {
  validateNewPassword(password);
  return argon2.hash(password, { ...PASSWORD_PROFILE, salt: randomBytes(16) });
}
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  if (!isPasswordInput(password)) return false;
  // Refuse corrupt/unbounded native work factors before invoking the native verifier.
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/.exec(hash);
  if (!match || Number(match[1]) < 19_456 || Number(match[1]) > 262_144
    || Number(match[2]) < 2 || Number(match[2]) > 10 || Number(match[3]) < 1 || Number(match[3]) > 4) return false;
  try { return await argon2.verify(hash, password); } catch { return false; }
}
