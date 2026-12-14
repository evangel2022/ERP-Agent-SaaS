/**
 * Tiny HTTP router on node:http.
 *
 *  • route patterns: "/api/sales/orders/:id"
 *  • each handler gets a RequestContext (session, params, query, body)
 *  • errors are HttpError → JSON { error: { code, message, details } }
 *  • every response carries CORS headers for the local Vite preview origin
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { config } from "./config.js";
import { HttpError, badRequest, unauthorized, forbidden } from "./lib/errors.js";
import { bearerFromHeader, resolveToken, hasPermission, type SessionContext } from "./lib/auth.js";
import { log } from "./lib/log.js";

export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  session: SessionContext | null;
  rawBody: string;
}

export type Handler = (ctx: Ctx, session: SessionContext) => Promise<unknown> | unknown;

interface Route {
  method: string;
  pattern: string;
  regex: RegExp;
  keys: string[];
  handler: Handler;
  /** true = no authentication required */
  public?: boolean;
  /** required permission; checked before the handler runs */
  perm?: string;
}

const routes: Route[] = [];

function compile(pattern: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const rx = pattern
    .replace(/\/:([A-Za-z0-9_]+)/g, (_m, k) => {
      keys.push(k);
      return "/([^/]+)";
    })
    .replace(/\//g, "\\/");
  return { regex: new RegExp("^" + rx + "$"), keys };
}

export function route(method: string, pattern: string, handler: Handler, opts: { public?: boolean; perm?: string } = {}): void {
  const { regex, keys } = compile(pattern);
  routes.push({ method: method.toUpperCase(), pattern, regex, keys, handler, public: opts.public, perm: opts.perm });
}

export const getRoute = (pattern: string, handler: Handler, opts?: { public?: boolean; perm?: string }) =>
  route("GET", pattern, handler, opts);
export const postRoute = (pattern: string, handler: Handler, opts?: { public?: boolean; perm?: string }) =>
  route("POST", pattern, handler, opts);
export const patchRoute = (pattern: string, handler: Handler, opts?: { public?: boolean; perm?: string }) =>
  route("PATCH", pattern, handler, opts);
export const deleteRoute = (pattern: string, handler: Handler, opts?: { public?: boolean; perm?: string }) =>
  route("DELETE", pattern, handler, opts);

function cors(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  res.setHeader("Access-Control-Max-Age", "600");
  // basic hardening headers (local only)
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<{ raw: string; parsed: unknown }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > 2 * 1024 * 1024) throw badRequest("Request body too large");
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return { raw: "", parsed: undefined };
  try {
    return { raw, parsed: JSON.parse(raw) };
  } catch {
    throw badRequest("Invalid JSON body");
  }
}

export function createApiServer(): ReturnType<typeof createServer> {
  return createServer(async (req, res) => {
    cors(res);
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const method = (req.method ?? "GET").toUpperCase();

    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const started = Date.now();
    let status = 200;
    try {
      // health + docs are public
      const isPublicPath = path === "/api/health" || path === "/api/meta" || path === "/api/auth/login" || path === "/api/auth/logout" || path === "/api/auth/throttle";

      let session: SessionContext | null = null;
      const token = bearerFromHeader(req.headers.authorization);
      if (token) session = resolveToken(token);

      if (!session && !isPublicPath) {
        throw unauthorized("Missing or invalid bearer token");
      }

      // NOTE (OSS 0.2.1 simple-login policy): `must_change_password` is no
      // longer used to gate business routes. It is an optional signal only
      // (see FORCE_PASSWORD_CHANGE); the default install does not set it.
      // Kept for backwards compatibility with the `mustChangePassword` field
      // in login / me responses.

      let matched: { route: Route; params: Record<string, string> } | null = null;
      let pathMatchedButMethod = false;
      for (const r of routes) {
        const m = r.regex.exec(path);
        if (!m) continue;
        if (r.method !== method) {
          pathMatchedButMethod = true;
          continue;
        }
        const params: Record<string, string> = {};
        r.keys.forEach((k, i) => {
          params[k] = decodeURIComponent(m[i + 1]);
        });
        matched = { route: r, params };
        break;
      }

      if (!matched) {
        throw new HttpError(pathMatchedButMethod ? 405 : 404, pathMatchedButMethod ? "METHOD_NOT_ALLOWED" : "NOT_FOUND",
          pathMatchedButMethod ? `Method ${method} not allowed on ${path}` : `No route for ${method} ${path}`);
      }

      // DEF-02: enforce the permission declared at route registration time
      // (router-level, so a route that only declares `{ perm }` cannot be left
      // open). Handler-level `requirePermission` remains as defence in depth.
      if (matched.route.perm && !matched.route.public) {
        if (!session) throw unauthorized("Missing or invalid bearer token");
        if (!hasPermission(session.role, matched.route.perm)) {
          throw forbidden(`Role "${session.role}" lacks permission "${matched.route.perm}"`);
        }
      }

      const { raw, parsed } = method === "GET" || method === "DELETE" ? { raw: "", parsed: undefined } : await readBody(req);

      const ctx: Ctx = {
        req, res, method, path, params: matched.params,
        query: url.searchParams, body: parsed, session, rawBody: raw,
      };

      if (!session) {
        // public route (health/meta)
        const result = await matched.route.handler(ctx, null as unknown as SessionContext);
        status = 200;
        sendJson(res, status, result ?? { ok: true });
        return;
      }

      const result = await matched.route.handler(ctx, session);
      status = 200;
      sendJson(res, status, result ?? { ok: true });
    } catch (err) {
      if (err instanceof HttpError) {
        status = err.status;
        sendJson(res, err.status, { error: { code: err.code, message: err.message, details: err.details } });
      } else {
        status = 500;
        const e = err as Error; log.error("unhandled error", { path, method, error: e?.message, stack: e?.stack?.split("\n").slice(0, 4).join(" | ") });
        sendJson(res, 500, { error: { code: "INTERNAL_ERROR", message: "Internal server error" } });
      }
    } finally {
      log.info("request", { method, path, status, ms: Date.now() - started });
    }
  });
}

export { config, log };




