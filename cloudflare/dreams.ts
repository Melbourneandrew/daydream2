import { Effect } from 'effect';
import { Database, reject } from './runtime';
import { combine } from './generation';

type Dream = { id: string; created_at: string };
type Concept = { id: string; content: string; dream_id: string };
const insertConcept = (
  db: D1Database,
  id: string,
  content: string,
  a: string | null,
  b: string | null,
  dream: string,
) =>
  db
    .prepare('INSERT INTO concepts(id,content,parent1_id,parent2_id,dream_id) VALUES(?,?,?,?,?)')
    .bind(id, content, a, b, dream);

export const listDreams = Effect.fn('Daydream.listDreams')(function* (query: URLSearchParams) {
  const offset = Number(query.get('offset') ?? 0),
    limit = Number(query.get('limit') ?? 20);
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    return yield* reject(422, 'Invalid pagination');
  const store = yield* Database;
  const { results: dreams } = yield* store.execute((db) =>
    db
      .prepare('SELECT id,created_at FROM dreams ORDER BY created_at DESC,id LIMIT ? OFFSET ?')
      .bind(limit, offset)
      .all<Dream>(),
  );
  const initial = dreams.length
    ? (yield* store.execute((db) =>
        db
          .prepare(
            'SELECT dream_id,content FROM concepts WHERE parent1_id IS NULL AND parent2_id IS NULL AND dream_id IN (' +
              dreams.map(() => '?').join(',') +
              ') ORDER BY created_at,rowid',
          )
          .bind(...dreams.map((d) => d.id))
          .all<Concept>(),
      )).results
    : [];
  const count = yield* store.execute((db) =>
    db.prepare('SELECT COUNT(*) AS n FROM dreams').first<number>('n'),
  );
  return {
    dreams: dreams.map((d) => ({
      ...d,
      label:
        initial
          .filter((c) => c.dream_id === d.id)
          .map((c) => c.content.trim().split(/\s+/)[0] || 'Unknown')
          .join(' ') || 'Unlabeled',
    })),
    total_count: count,
    has_more: offset + limit < (count ?? 0),
  };
});
export const startDream = Effect.fn('Daydream.startDream')(function* (
  ip: string,
  a: string,
  b: string,
) {
  const merged = yield* combine(ip, a, b);
  const store = yield* Database;
  const [id, p, q, r] = Array.from({ length: 4 }, () => crypto.randomUUID());
  yield* store.execute((db) =>
    db.batch([
      db.prepare('INSERT INTO dreams(id) VALUES(?)').bind(id),
      insertConcept(db, p, a, null, null, id),
      insertConcept(db, q, b, null, null, id),
      insertConcept(db, r, merged, p, q, id),
    ]),
  );
  return { success: true, dream_id: id };
});
export const loadDream = Effect.fn('Daydream.loadDream')(function* (
  id: string,
  append: boolean,
  ip: string,
) {
  const store = yield* Database;
  const dream = yield* store.execute((db) =>
    db.prepare('SELECT * FROM dreams WHERE id=?').bind(id).first<Dream>(),
  );
  if (!dream) return yield* reject(404, 'Dream not found');
  if (!append) {
    const { results } = yield* store.execute((db) =>
      db
        .prepare('SELECT * FROM concepts WHERE dream_id=? ORDER BY created_at,rowid')
        .bind(id)
        .all<Concept>(),
    );
    return { dream, concepts: results };
  }
  const { results: pair } = yield* store.execute((db) =>
    db
      .prepare('SELECT id,content FROM concepts WHERE dream_id=? ORDER BY random() LIMIT 2')
      .bind(id)
      .all<Concept>(),
  );
  if (pair.length < 2) return yield* reject(400, 'Insufficient concepts');
  const [left, right] = pair;
  const merged = yield* combine(ip, left.content.slice(0, 240), right.content.slice(0, 240));
  yield* store.execute((db) =>
    insertConcept(db, crypto.randomUUID(), merged, left.id, right.id, id).run(),
  );
  return { success: true };
});
