// Netlify entry point: every /api/* request runs the same app as server.js.
// The web pages themselves (public/) are served by Netlify directly.
// Needs TURSO_DATABASE_URL and TURSO_AUTH_TOKEN (Netlify > Site configuration > Environment variables).
import { openStore } from '../../src/db.js';
import { createApp } from '../../src/app.js';
import { HttpError } from '../../src/http.js';
import { toFetchHandler } from '../../src/serverless.js';
import { pushesInFlight } from '../../src/push.js';

let handler = null;

function init() {
  if (!process.env.TURSO_DATABASE_URL) {
    throw new Error('TURSO_DATABASE_URL non défini : ajoutez-le dans les variables d’environnement Netlify.');
  }
  const store = openStore();
  // The demo venues are built once from a computer (npm run demo:turso), not rebuilt here:
  // it is thousands of documents, too much for one request.
  const demo = {
    ensure(kind = 'restaurant') {
      const c = store.listCompanies().find((x) => x.demo && !x.sandbox && (x.demoKind || 'restaurant') === kind);
      if (!c) throw new HttpError(503, 'demo_unavailable', 'Démo indisponible / Demo unavailable');
      return c.id;
    },
  };
  const app = createApp({
    store,
    publicDir: '/nonexistent', // pages are served by Netlify, not by the function
    publicUrl: (process.env.PUBLIC_URL || process.env.URL || '').replace(/\/+$/, ''),
    superAdmins: (process.env.SIKA_SUPERADMINS || '').split(',').map((e) => e.trim()).filter(Boolean),
    demo: process.env.SIKA_DEMO === 'off' ? null : demo,
  });
  store.purgeExpiredSessions();
  return toFetchHandler(app);
}

export default async (request, context) => {
  try {
    handler ??= init();
  } catch (err) {
    console.error('[sika-suite] démarrage impossible :', err);
    return Response.json({ error: { code: 'not_configured', message: 'Service indisponible / Service unavailable' } }, { status: 503 });
  }
  const response = await handler(request, context);
  // Phone notifications leave after the answer: keep the function alive until they are sent.
  if (context?.waitUntil) context.waitUntil(pushesInFlight());
  else await pushesInFlight();
  return response;
};

export const config = { path: '/api/*' };
