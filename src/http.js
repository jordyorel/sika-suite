import { SECURITY_HEADERS } from './security.js';

/** Said to guests when a venue is not in the Sika app yet, or no longer (src/venue.js, approved). */
export const NOT_APPROVED = 'Cet établissement n’est pas encore ouvert sur SIKA / This venue is not open on SIKA yet';

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** Return a body with an explicit status code from a route handler. */
export class Reply {
  constructor(status, body) { this.status = status; this.body = body; }
}

/** Return raw bytes (e.g. an image) instead of JSON. */
export class RawReply {
  constructor(contentType, buffer, headers = {}) { this.contentType = contentType; this.buffer = buffer; this.headers = headers; }
}

/** Hand the raw request/response to the route (Server-Sent Events, long-lived streams). */
export class StreamReply {
  constructor(start) { this.start = start; }
}

/** Decode a base64 image data URL (PNG, JPEG or WebP only). Returns null when invalid. */
export function decodeImage(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  return m ? { type: m[1], buffer: Buffer.from(m[2], 'base64') } : null;
}

export function sendRaw(res, reply) {
  res.writeHead(200, {
    'Content-Type': reply.contentType,
    'Content-Length': reply.buffer.length,
    ...SECURITY_HEADERS,
    ...reply.headers,
  });
  res.end(reply.buffer);
}

export function sendJson(res, status, body) {
  const data = JSON.stringify(body ?? null);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  });
  res.end(data);
}

export function sendError(res, err) {
  const status = err.status || 500;
  const body = {
    error: {
      code: err.code || 'internal_error',
      message: status === 500 ? 'Erreur interne du serveur / Internal server error' : err.message,
      ...(err.extra && Object.keys(err.extra).length ? { details: err.extra } : {}),
    },
  };
  sendJson(res, status, body);
}

export function readJson(req, limit = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'payload_too_large', 'Requête trop volumineuse / Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'invalid_json', 'JSON invalide / Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** The body as it came (a piece of a video), up to `limit` bytes. */
export async function readRaw(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'payload_too_large', 'Requête trop volumineuse / Payload too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

/** Tiny router supporting :param segments. */
export class Router {
  constructor() { this.routes = []; }

  add(method, pattern, handler, opts = {}) {
    const keys = [];
    const source = pattern
      .replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; });
    this.routes.push({ method, re: new RegExp(`^${source}/?$`), keys, handler, opts });
    return this;
  }

  match(method, pathname) {
    let pathMatched = false;
    for (const route of this.routes) {
      const m = route.re.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (route.method !== method) continue;
      const params = {};
      route.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route, params };
    }
    return { route: null, pathMatched };
  }
}
