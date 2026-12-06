import { Effect, Layer } from 'effect';
import { Database, databaseLayer, json, reject, type Env } from './runtime';
import { Generator, generationLayer } from './generation';
import { listDreams, loadDream, startDream } from './dreams';
import { readPair } from './request';
const api = Effect.fn('Daydream.api')(function* (req: Request, url: URL) {
  const { method, headers } = req;
  const path = url.pathname;
  if (method === 'GET' && ['/health', '/v1', '/v1/', '/v1/health'].includes(path)) {
    const store = yield* Database;
    yield* store.execute((db) => db.prepare('SELECT id FROM dreams LIMIT 1').first());
    return json({ status: 'healthy', database: 'connected', message: 'All systems operational' });
  }
  if (method === 'GET' && path === '/v1/dream/list')
    return json(yield* listDreams(url.searchParams));
  if (
    headers.get('sec-fetch-site') === 'cross-site' ||
    (headers.has('origin') && headers.get('origin') !== url.origin)
  )
    return yield* reject(403, 'Cross-origin request');
  const ip = headers.get('cf-connecting-ip') || 'unknown';
  if (method === 'GET' && path === '/v1/dream/new') {
    const generator = yield* Generator;
    const lines = yield* generator.generate(
      ip,
      'Return exactly two unrelated imaginative concepts of 3 to 10 words each. One per line. No introduction, labels or explanations.',
      'Invent two new concepts.',
    );
    if (lines.length < 2) return yield* reject(502, 'Could not generate two concepts');
    return json({ concepts: lines.slice(0, 2).map((content) => ({ content })) });
  }
  if (method === 'POST' && path === '/v1/dream/start') {
    const { concept_1, concept_2 } = yield* readPair(req);
    return json(yield* startDream(ip, concept_1.trim(), concept_2.trim()));
  }
  const match = path.match(/^\/v1\/dream\/([a-f\d-]{36})(\/continue)?$/i);
  if (match && ((method === 'GET' && !match[2]) || (method === 'POST' && match[2])))
    return json(yield* loadDream(match[1], !!match[2], ip));
  return yield* reject(404, 'Unknown endpoint');
});
export default {
  fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (!/^\/v1(?:\/|$)/.test(url.pathname) && url.pathname !== '/health')
      return env.ASSETS.fetch(request);
    return api(request, url).pipe(
      Effect.provide(Layer.merge(databaseLayer(env.DB), generationLayer(env))),
      Effect.catchTag('ApiError', (e) => Effect.succeed(json({ detail: e.message }, e.status))),
      Effect.runPromise,
    );
  },
} satisfies ExportedHandler<Env>;
