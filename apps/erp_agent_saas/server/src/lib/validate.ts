/**
 * Minimal request validation helpers.
 * No external dependency: we validate the shapes we need, with clear messages.
 */
import { badRequest } from "./errors.js";

export function asObject(v: unknown): Record<string, unknown> {
  if (v === null || typeof v !== "object" || Array.isArray(v)) {
    throw badRequest("Request body must be a JSON object");
  }
  return v as Record<string, unknown>;
}

export function str(body: Record<string, unknown>, key: string, opts?: { optional?: boolean; max?: number }): string {
  const v = body[key];
  if (v === undefined || v === null || v === "") {
    if (opts?.optional) return "";
    throw badRequest(`Missing required field "${key}"`);
  }
  if (typeof v !== "string") throw badRequest(`Field "${key}" must be a string`);
  const s = v.trim();
  if (opts?.max && s.length > opts.max) throw badRequest(`Field "${key}" exceeds ${opts.max} characters`);
  return s;
}

export function num(body: Record<string, unknown>, key: string, opts?: { optional?: boolean; min?: number; max?: number }): number {
  const v = body[key];
  if (v === undefined || v === null || v === "") {
    if (opts?.optional) return 0;
    throw badRequest(`Missing required field "${key}"`);
  }
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) throw badRequest(`Field "${key}" must be a number`);
  if (opts?.min !== undefined && n < opts.min) throw badRequest(`Field "${key}" must be >= ${opts.min}`);
  if (opts?.max !== undefined && n > opts.max) throw badRequest(`Field "${key}" must be <= ${opts.max}`);
  return n;
}

export function int(body: Record<string, unknown>, key: string, opts?: { optional?: boolean; min?: number; max?: number }): number {
  const n = num(body, key, opts);
  if (!Number.isInteger(n)) throw badRequest(`Field "${key}" must be an integer`);
  return n;
}

export function oneOf<T extends string>(body: Record<string, unknown>, key: string, allowed: readonly T[], opts?: { optional?: boolean }): T {
  const v = body[key];
  if (v === undefined || v === null || v === "") {
    if (opts?.optional) return allowed[0];
    throw badRequest(`Missing required field "${key}"`);
  }
  if (typeof v !== "string" || !allowed.includes(v as T)) {
    throw badRequest(`Field "${key}" must be one of: ${allowed.join(", ")}`);
  }
  return v as T;
}

export function arrayOf<T = Record<string, unknown>>(v: unknown, key: string): T[] {
  if (!Array.isArray(v)) throw badRequest(`Field "${key}" must be an array`);
  return v.map((item, i) => {
    if (item === null || typeof item !== "object") throw badRequest(`${key}[${i}] must be an object`);
    return item as T;
  });
}

/** Parse a positive integer path/query id-like value. */
export function requireId(v: string | undefined, what: string): string {
  if (!v || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(v)) throw badRequest(`Invalid ${what}`);
  return v;
}
