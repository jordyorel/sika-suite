// Runs the app's Node handler (req, res) inside a serverless function that speaks the web
// standard Request / Response (Netlify Functions).
import { Readable, Writable } from 'node:stream';

// Serverless functions cannot hold a live stream open for minutes. A guest's order tracking
// (Server-Sent Events) gets the current state, then the browser reconnects after this delay.
const SSE_RETRY_MS = 8000;

export function toFetchHandler(handle) {
  return async (request, context = {}) => {
    const url = new URL(request.url);
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const body = hasBody ? Buffer.from(await request.arrayBuffer()) : null;

    const req = Readable.from(body && body.length ? [body] : []);
    req.method = request.method;
    req.url = url.pathname + url.search;
    req.headers = Object.fromEntries(request.headers);
    req.socket = { remoteAddress: context.ip || request.headers.get('x-nf-client-connection-ip') || 'unknown' };

    let status = 200;
    const headers = {};
    const chunks = [];
    let finished;
    const done = new Promise((resolve) => { finished = resolve; });
    const res = new Writable({
      write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); },
      final(cb) { cb(); finished(); },
    });
    res.writeHead = (code, h = {}) => {
      status = code;
      for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = String(v);
      res.headersSent = true;
      return res;
    };
    res.setHeader = (k, v) => { headers[k.toLowerCase()] = String(v); };
    res.getHeader = (k) => headers[k.toLowerCase()];

    await handle(req, res);

    // A live stream (order tracking): send what was written so far and close.
    if (!res.writableEnded && String(headers['content-type'] || '').startsWith('text/event-stream')) {
      req.emit('close'); // the route stops listening for changes
      res.end(`retry: ${SSE_RETRY_MS}\n\n`);
    }
    await done;

    delete headers['content-length'];
    delete headers.connection;
    const payload = Buffer.concat(chunks);
    return new Response(request.method === 'HEAD' || status === 204 || status === 304 ? null : payload, { status, headers });
  };
}
