/** Typed application errors mapped to HTTP status codes. */

export class HttpError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (m: string, d?: unknown) => new HttpError(400, "BAD_REQUEST", m, d);
export const unauthorized = (m = "Authentication required") => new HttpError(401, "UNAUTHORIZED", m);
export const forbidden = (m = "Forbidden") => new HttpError(403, "FORBIDDEN", m);
export const notFound = (m = "Not found") => new HttpError(404, "NOT_FOUND", m);
export const conflict = (m: string, d?: unknown) => new HttpError(409, "CONFLICT", m, d);
export const unprocessable = (m: string, d?: unknown) => new HttpError(422, "UNPROCESSABLE", m, d);
export const notImplemented = (m = "Not implemented") => new HttpError(501, "NOT_IMPLEMENTED", m);
