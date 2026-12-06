import { Context, Data, Effect, Layer } from 'effect';
export interface Env {
  readonly DB: D1Database;
  readonly RATE: RateLimit;
  readonly AI: Ai;
  readonly ASSETS: Fetcher;
  readonly MODEL: '@cf/google/gemma-4-26b-a4b-it';
  readonly GATEWAY: string;
  readonly DAILY_CALLS: string;
}

export class ApiError extends Data.TaggedError('ApiError')<{
  readonly status: number;
  readonly message: string;
}> {}
export const reject = (status: number, message: string) => new ApiError({ status, message });
export const unavailable = () => reject(503, 'Service temporarily unavailable');
export const external = <A>(action: () => Promise<A>) =>
  Effect.tryPromise({ try: action, catch: unavailable });

export class Database extends Context.Service<
  Database,
  { readonly execute: <A>(operation: (db: D1Database) => Promise<A>) => Effect.Effect<A, ApiError> }
>()('@daydream/Database') {}
export const databaseLayer = (db: D1Database) =>
  Layer.succeed(Database, {
    execute: <A>(operation: (db: D1Database) => Promise<A>) => external(() => operation(db)),
  });
export const json = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
