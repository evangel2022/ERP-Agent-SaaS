/** Small shared utilities: ids, money, time, hashing. */
import { randomUUID, createHash, timingSafeEqual, randomBytes, scryptSync } from "node:crypto";

export const nowIso = (): string => new Date().toISOString();

export const uuid = (): string => randomUUID();

/** Stable JSON stringify — sorted keys — for deterministic hashing/digests. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(obj[k])).join(",") + "}";
}

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

export function digestArgs(args: unknown): string {
  return "sha256:" + sha256(canonicalJson(args));
}

// ---------------------------------------------------------------- money ---

/** Parse a yuan string/number into integer cents. Accepts "42000", 42000.5. */
export function toCents(v: number | string): number {
  const n = typeof v === "string" ? Number(v) : v;
  if (!Number.isFinite(n)) throw new Error("invalid amount");
  return Math.round(n * 100);
}

export const toYuan = (cents: number): number => Math.round(cents) / 100;

// ------------------------------------------------------------ passwords ---

export function hashPassword(plain: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(plain, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(plain: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1], "hex");
  const expected = Buffer.from(parts[2], "hex");
  const actual = scryptSync(plain, salt, 64);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("hex");
  return { token, hash: sha256(token) };
}

export const hashToken = (token: string): string => sha256(token);

/** ISO date (YYYY-MM-DD) offset by days from today (UTC). */
export function dateOffset(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

export function daysBetween(aIsoDate: string, bIsoDate: string): number {
  const a = new Date(aIsoDate + "T00:00:00Z").getTime();
  const b = new Date(bIsoDate + "T00:00:00Z").getTime();
  return Math.round((b - a) / 86400000);
}
